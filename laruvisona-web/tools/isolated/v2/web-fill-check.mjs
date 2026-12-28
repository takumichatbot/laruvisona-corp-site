#!/usr/bin/env node
/*
  Web の制作スタジオ：お店のことを書いて、例文の所を AI にまとめてもらう（components/studio/DraftFill.tsx）。2026-12-23
    LARUHP_V2_FAKE_ANTHROPIC=1 で isolated-v2.sh api-start（fake-anthropic.mjs を先に）→  node tools/isolated/v2/web-fill-check.mjs
  新しいサイトを作る → 例文の案内 → 書く → できた文を直す → 入れる → 取り消しで戻る・やり直しで入る → 保存 → 公開の準備で、使わない所を外す
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const PHONE = Number(process.env.WIDTH ?? 1360) <= 900;   // スマホの幅：編集の欄は下のシートの中なので、案内は完成像の上に出る
const NOTE = PHONE ? '[data-examples-strip]' : '[data-examples]', OPEN = PHONE ? '[data-examples-strip] button' : '[data-open-fill]';
const API = process.env.API ?? 'http://127.0.0.1:3330';
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'fill'); fs.mkdirSync(OUT, { recursive: true });
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${ng.length}.png` }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); };
await fetch('http://127.0.0.1:9840/__test', { method: 'POST', body: '{}' });   // 偽物の AI：前の確かめの「断る」などを戻す
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: Number(process.env.WIDTH ?? 1360), height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const p = await ctx.newPage(); p.setDefaultTimeout(60000); const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => void d.accept());
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1500);
if (await p.locator('input[type="email"], input[name="email"]').count()) { await p.locator('input[type="email"], input[name="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"]').first().click(); await p.waitForTimeout(1500); const yes = p.locator('button', { hasText: /許可|はい|続ける/ }); if (await yes.count()) await yes.first().click(); }
await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 90000 });
let id = '';
const own = () => p.evaluate(async () => (await (await fetch('/api/sites')).json()).sites);
for (const x of await own()) if (x.name === 'みなと整骨院') await p.evaluate(async (i) => { await fetch(`/api/sites/${i}`, { method: 'DELETE' }); }, x.id);
await check('新しいサイト：下書きに、例文の案内が出る', async () => {
  await p.goto(`${API}/laruHP/studio?new=1`); await p.locator('.ls-industry-pills button', { hasText: '整' }).first().click();
  await p.locator('input[autocomplete="organization"], .ls-field input').first().fill('みなと整骨院'); await p.locator('button', { hasText: '雰囲気を選ぶ' }).click();
  await p.locator('.ls-mood-controls button[type="button"]', { hasText: /この|見せ方で|はじめる|編集/ }).last().click();
  await p.locator(NOTE).first().waitFor(); is(/例文のままの所が、あと \d+ か所あります/.test(await p.locator(NOTE).innerText()), await p.locator(NOTE).innerText()); await p.screenshot({ path: `${OUT}/1-banner.png` });
});
await check('書く → 読んで直す → 入れる。取り消し 1 回で入れる前に戻り、やり直しで入る', async () => {
  await p.locator(OPEN).click(); await p.locator('[data-draft-fill]').waitFor(); await p.locator('[data-fill-make]').click(); is(/1 つ以上の欄/.test(await p.locator('.df-error').innerText()), '何も書いていないとき'); await p.screenshot({ path: `${OUT}/2-ask.png` });
  await p.locator('[data-answer="services"]').fill('肩・首の施術 40分 4,500円、腰の施術 60分 6,500円'); await p.locator('[data-answer="strength"]').fill('はじめから終わりまで同じ人が担当します'); await p.locator('[data-answer="hours"]').fill('平日は10時から19時、土曜は17時まで。日曜と祝日は休み'); await p.locator('[data-answer="place"]').fill('横浜市中区本町1-2-3。電話は 045-123-4567');
  await p.locator('[data-fill-make]').click(); await p.locator('[data-fill-apply]').waitFor(); await p.screenshot({ path: `${OUT}/3-check.png` });
  await p.locator('.df-row input').first().fill('肩と首の施術'); await p.locator('[data-fill-apply]').click(); await p.locator('[data-draft-fill]').waitFor({ state: 'detached' }); await p.waitForTimeout(600);
  const text = async () => p.locator('iframe').first().contentFrame().locator('body').innerText();
  is((await text()).includes('肩と首の施術') && (await text()).includes('4,500円'), '完成像に出る'); is(/あと 1 か所/.test(await p.locator(NOTE).innerText()), await p.locator(NOTE).innerText()); await p.screenshot({ path: `${OUT}/4-after.png` });
  await p.locator('.se-history-controls button').first().click(); await p.waitForTimeout(700); is(!(await text()).includes('肩と首の施術'), '取り消し'); await p.locator('.se-history-controls button').nth(1).click(); await p.waitForTimeout(700); is((await text()).includes('肩と首の施術'), 'やり直し');
});
await check('保存：サイトの中身と、検索に出す営業時間・電話が入る', async () => {
  await p.locator('button', { hasText: /^保存$/ }).first().click(); await p.waitForFunction(() => /\d に保存/.test(document.body.innerText)); await p.waitForTimeout(800);
  id = (await own()).find((x) => x.name === 'みなと整骨院')?.id ?? ''; is(id, '保存できていない');
  const s = (await p.evaluate(async (i) => (await (await fetch(`/api/sites/${i}`)).json()).site, id)); is(JSON.stringify(s.settings_json.businessInfo.openingHours) === '["Mo-Fr 10:00-19:00","Sa 10:00-17:00"]' && s.settings_json.businessInfo.phone === '045-123-4567', JSON.stringify(s.settings_json.businessInfo));
  is(JSON.stringify(s.blocks_json).includes('肩と首の施術'), '中身');
});
await check('公開の準備：できていない言い方で出て、使わない例文をまとめて外せる', async () => {
  await p.locator('header button', { hasText: '公開の準備' }).first().click().catch(() => p.locator('button', { hasText: '公開の準備' }).first().click()); await p.getByText('例文のままの所が残っています').waitFor(); await p.screenshot({ path: `${OUT}/5-ready.png` });
  await p.locator('[data-ready-drop]').click(); await p.waitForTimeout(700); is(await p.getByText('例文のままの所が残っています').count() === 0, 'まだ残っている');
});
if (id) await p.evaluate(async (i) => { await fetch(`/api/sites/${i}`, { method: 'DELETE' }); }, id);
is(!errors.length, `画面のエラー：${errors.slice(0, 3).join(' / ')}`);
await b.close();
console.log(`\n${good} 件 OK${ng.length ? `／${ng.length} 件 NG：\n  ${ng.join('\n  ')}` : ''}`);
process.exit(ng.length ? 1 : 0);
