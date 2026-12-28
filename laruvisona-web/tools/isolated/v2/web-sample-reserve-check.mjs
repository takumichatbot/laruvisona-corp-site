#!/usr/bin/env node
/*
  見本の美容室「結い庵」（/hp-sample/yuian。laruhp.com では /demo/yuian）：サイト → 空き → 予約する → 変える → 取り消す。2026-12-28
    isolated-v2.sh api-start のあと：node tools/isolated/v2/web-sample-reserve-check.mjs
  サーバーへは、何も送らない。予約は、その人のブラウザの中だけに残る（タブを閉じると消える）
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const API = process.env.API ?? 'http://127.0.0.1:3330', SITE = `${API}/hp-sample/yuian`;
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'sample-reserve'); fs.mkdirSync(OUT, { recursive: true });
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${good + ng.length}.png`, fullPage: true }).catch(() => undefined); } };
const is = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, m) => is(JSON.stringify(a) === JSON.stringify(b), `${m}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);

const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' }), p = await ctx.newPage(); p.setDefaultTimeout(20000);
const errors = [], sent = [];
const watch = (page) => { page.on('pageerror', (e) => errors.push(e.message)); page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) sent.push(`${r.method()} ${u.pathname}`); }); };
watch(p);
const settled = async (q = p) => { await q.waitForFunction(() => document.querySelector('[aria-busy="false"] button[data-day]')); await q.waitForTimeout(80); };
const times = (q = p) => q.locator('main form button').evaluateAll((xs) => xs.map((x) => x.textContent.trim()).filter((t) => /^\d+:\d\d$/.test(t)));
const time = (t, q = p) => q.locator('main form button', { hasText: new RegExp(`^${t}$`) });
const pressed = (q = p) => q.locator('button[data-day][aria-pressed=true]').getAttribute('data-day');
const notice = '見本なので、実際には送られていません。';
let first = '', at = '';

await check('サイト：最初の画面のボタン → 予約の欄 → 見本の予約のページへ', async () => {
  await p.goto(SITE); await p.locator('.lhp-hero a', { hasText: '空いている時間を見る' }).click(); await p.waitForTimeout(900);
  const go = p.locator('.lhp-sticky-cta-btn', { hasText: '空き時間を見て予約する' }).first(); is(await go.isVisible(), '予約の欄'); const box = await go.boundingBox(); is(box.y > 0 && box.y < 900, `予約の欄まで動いていない ${JSON.stringify(box)}`);
  await go.click(); await p.waitForURL(/\/yuian\/reserve$/); await settled(); is(await p.locator('h1', { hasText: 'ご予約' }).isVisible(), '見出し'); is(await p.locator('.sx-tag').isVisible(), '見本の札'); await p.screenshot({ path: `${OUT}/1-week.png`, fullPage: true });
});
await check('空き：1 週間の印がある。火曜はお休み。担当の人をしぼると替わる', async () => {
  const marks = await p.locator('button[data-day]').evaluateAll((xs) => xs.map((x) => [x.dataset.day, x.dataset.mark])); eq(marks.length, 7, '日の数');
  for (const [day, mark] of marks) if (new Date(`${day}T00:00:00Z`).getUTCDay() === 2) eq(mark, '休', `${day}（火）`); is(new Set(marks.map((m) => m[1])).size >= 2, marks.join('・')); is((await times()).length > 0, '時間が出ていない');
  await p.locator('main select').selectOption({ label: '間宮 千夏' }); await p.waitForTimeout(100); await settled();
  for (const [day, mark] of await p.locator('button[data-day]').evaluateAll((xs) => xs.map((x) => [x.dataset.day, x.dataset.mark]))) if (new Date(`${day}T00:00:00Z`).getUTCDay() === 3) is(['休', '−'].includes(mark), `間宮さんの水曜：${mark}`);
});
await check('予約する：その場で決まる。「実際には送られていません」と出る', async () => {
  await p.getByRole('button', { name: '次の週' }).click(); await p.waitForTimeout(200); await settled(); first = await pressed(); at = (await times())[0]; await time(at).click(); await p.locator('main input[autocomplete=name]').fill('山田 花子'); await p.locator('main input[type=email]').fill('hanako@example.com');
  await p.getByRole('button', { name: 'この内容で予約を確定' }).click(); await p.getByText('ご予約が確定しています').waitFor(); const card = await p.locator('main').innerText(); is(card.includes(at) && card.includes('カット') && card.includes('間宮 千夏') && card.includes('6,600円'), card.slice(0, 400)); await p.getByText(notice).waitFor(); await p.screenshot({ path: `${OUT}/2-done.png`, fullPage: true });
});
await check('読み直しても残っている。変える・取り消すも、その場でできる', async () => {
  await p.reload(); await p.getByText('ご予約が確定しています').waitFor(); await p.getByRole('button', { name: '日時を変更する' }).click(); await settled(); eq(await pressed(), first, '予約の日から始まる'); is((await times()).includes(at), '自分の時間は空いている'); const other = (await times()).filter((t) => t !== at).at(-1); is(other, '別の時間が無い'); await time(other).click(); await p.getByRole('button', { name: 'この日時に変更する' }).click(); await p.getByText(other).first().waitFor();
  await p.getByRole('button', { name: 'キャンセルする' }).click(); await p.getByRole('button', { name: 'キャンセルする' }).click(); await p.getByText('キャンセルしました').waitFor();
});
await check('同じ時間は、もう一度は取れない（別の人が先に取ったときと同じわけが出る）', async () => {
  await p.goto('about:blank'); await p.goto(`${SITE}/reserve`); await settled(); await p.getByRole('button', { name: '次の週' }).click(); await p.waitForTimeout(200); await settled(); const t = (await times())[0], day = await pressed();
  await p.locator('main select').selectOption({ index: 1 }); await p.waitForTimeout(100); await settled(); const mine = (await times())[0], d2 = await pressed(); await time(mine).click(); await p.locator('main input[autocomplete=name]').fill('山田 花子'); await p.locator('main input[type=email]').fill('hanako@example.com'); await p.getByRole('button', { name: 'この内容で予約を確定' }).click(); await p.getByText('ご予約が確定しています').waitFor();
  await p.goto('about:blank'); await p.goto(`${SITE}/reserve`); await settled(); await p.locator('main select').selectOption({ index: 1 }); await p.waitForTimeout(100); await settled(); await p.locator('input[type=date]').fill(d2); await p.waitForTimeout(200); await settled(); is(!(await pressed() === d2 && (await times()).includes(mine)), `${d2} ${mine} が、まだ空いている`); is(t && day, '空き');
});
await check('スマホ：はみ出さない。札が、予約のボタンを隠さない', async () => {
  const q = await (await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', isMobile: true, hasTouch: true, deviceScaleFactor: 2 })).newPage(); watch(q); await q.goto(`${SITE}/reserve`); await settled(q); is(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'はみ出し'); await q.screenshot({ path: `${OUT}/3-phone.png`, fullPage: true });
  await time((await times(q))[0], q).tap(); await q.locator('main input[autocomplete=name]').fill('山田 花子'); await q.locator('main input[type=email]').fill('hanako@example.com'); await q.getByRole('button', { name: 'この内容で予約を確定' }).tap(); await q.getByText('ご予約が確定しています').waitFor(); await q.waitForTimeout(900); await q.screenshot({ path: `${OUT}/4-phone-done.png` });
  for (const page of ['', '/menu', '/style', '/salon', '/yoyaku']) { await q.goto(`${SITE}${page}`); await q.waitForTimeout(300); is(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `はみ出し ${page}`); }
});
await check('チャット：「今週、空いていますか？」に答えて、予約のページへ案内する', async () => {
  await p.goto(SITE); await p.locator('.sx-open').click(); await p.getByText('今週、空いていますか？').first().click(); await p.getByText('空いている時間は、「ご予約」のページで見られます。').waitFor(); await p.screenshot({ path: `${OUT}/5-chat.png` });
});
await check('サーバーへ、予約も問い合わせも送っていない。画面のエラーも無い', async () => { eq(sent.filter((x) => !/\/api\/hp\/track|\/api\/laru\/auth/.test(x)), [], '送ったもの'); is(!errors.length, errors.slice(0, 3).join(' / ')); });
await b.close();
console.log(`\n${good} OK / ${ng.length} NG｜${OUT}`);
process.exit(ng.length ? 1 : 0);
