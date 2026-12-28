#!/usr/bin/env node
/*
  予約の受け方：「希望の日時」で始めたサイトを、「空いている時間から選んでもらう」に替えて、お客さまが予約できるまで。2026-12-28
    isolated-v2.sh api-start のあと：node tools/isolated/v2/web-booking-setup-check.mjs
  予約の節が 2 枚目のページにあるサイト。欄が 2 つにならない・受け付けの前に公開しようとすると知らせる・前の「固定枠」は使っている人にだけ
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const API = process.env.API ?? 'http://127.0.0.1:3330', NAME = '結い庵（予約の受け方の確かめ）';
const OUT = path.join(process.env.OUT || '/tmp/laru-web-check', 'booking-setup'); fs.mkdirSync(OUT, { recursive: true });
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); await p.screenshot({ path: `${OUT}/ng-${good + ng.length}.png` }).catch(() => undefined); } };
const is = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, m) => is(JSON.stringify(a) === JSON.stringify(b), `${m}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' }), p = await ctx.newPage(); p.setDefaultTimeout(30000);
const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => void d.accept());
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.waitForTimeout(1000);
if (await p.locator('input[type="email"], input[name="email"]').count()) { await p.locator('input[type="email"], input[name="email"]').first().fill('owner@example.com'); await p.locator('input[type="password"]').first().fill('Passw0rd-101'); await p.locator('button[type="submit"]').first().click(); }
await p.waitForURL(/\/laruHP\/dashboard/, { timeout: 90000 });
const H = { 'Content-Type': 'application/json', 'X-LARU-CID': 'cmp_test' };
const api = (url, method = 'GET', body) => p.evaluate(async ([url, method, body, H]) => { const r = await fetch(url, { method, headers: H, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json().catch(() => null) }; }, [url, method, body, H]);
const wipe = async () => { for (const x of (await api('/api/sites')).json.sites) if (x.name === NAME) await api(`/api/sites/${x.id}`, 'DELETE'); };
await wipe();
const design = { ink: '#2a2724', bg: '#ffffff', accent: '#8a6a43', onAccent: '#ffffff', surface: '#f7f4ef', line: '#e2dcd2', bodyScale: 1, bodyLeading: 2, bodyTracking: 0.02, headingScale: 1, headingTracking: 0.05, headingWeight: 500, space: 'roomy', radius: 6, buttonShape: 'soft', readWidth: 38, photoRatio: '4:3', titleRule: 'none' };
const pages = [
  { id: 'p1', name: 'はじめに', path: '/', blocks: [{ id: 'h1', type: 'hero', data: { heading: '結い庵', subheading: '席が三つの美容室です。', ctaText: '予約する', ctaLink: '#p2' } }, { id: 'h2', type: 'paragraph', data: { text: '乾かすだけでまとまるように、切っています。' } }] },
  { id: 'p2', name: 'ご予約', path: '/yoyaku', blocks: [{ id: 'k0', type: 'heading', data: { text: '予約のこと' } }, { id: 'k1', type: 'booking', data: { mode: 'simple', heading: 'ご予約', subtext: '希望日時をお送りください。', timeSlots: ['10:00'], buttonText: '希望日時を送る', buttonColor: '#8a6a43', bgColor: '#f7f4ef' } }] },
];
const made = (await api('/api/sites', 'POST', { name: NAME, industry: 'beauty', blocks_json: { v: 2, pages }, seo_json: {}, settings_json: { design, fontFamily: 'mincho' } })).json.site, ID = made.id;
const site = async () => (await api(`/api/sites/${ID}`)).json.site;
const frame = () => p.locator('.se-canvas iframe').first().contentFrame();
const manager = async () => { await p.goto(`${API}/laruHP/booking/schedule?siteId=${ID}`); await p.getByRole('button', { name: '予約一覧' }).waitFor(); await p.waitForTimeout(600); };

await check('予約管理：前の「固定枠」の入口は、使っていない人には出ない。準備は、設定 → 受け付け → サイトに置く、の順', async () => {
  await manager(); is(await p.getByRole('link', { name: '以前の固定枠' }).count() === 0, '前の入口が出ている'); await p.getByRole('button', { name: 'サイトに設置・共有' }).click();
  eq(await p.locator('ul li strong').allInnerTexts().then((x) => x.slice(0, 3)), ['受付の設定を保存', 'オンライン受付を開始', '予約ボタンを置いて、サイトを公開'], '順番'); await p.screenshot({ path: `${OUT}/1-share.png` });
});
await check('制作画面：「ご予約」のページにある欄の、受け方だけが替わる。取り消しで戻る', async () => {
  await p.getByRole('link', { name: '制作画面で予約の欄を用意する' }).click(); await p.waitForURL(/studio\?.*booking=schedule/); const go = p.getByRole('button', { name: '予約の欄を用意する', exact: true }); await go.waitFor(); await p.screenshot({ path: `${OUT}/2-studio.png` });
  await go.click(); await p.getByRole('button', { name: '用意できています' }).waitFor(); eq(await p.locator('.pl-list li[data-current] strong').innerText(), 'ご予約', '開いているページ'); await frame().locator('a', { hasText: '空き時間を見て予約する' }).waitFor();
  await p.getByRole('button', { name: '取り消す', exact: true }).click(); await go.waitFor(); await go.click(); await p.getByRole('button', { name: '用意できています' }).waitFor(); await p.screenshot({ path: `${OUT}/3-switched.png` });
});
await check('節の設定：「予約の受け方」に、選べるものが 2 つ。替えると、使わない項目が消える・説明が替わる', async () => {
  const select = p.locator('label', { hasText: '予約の受け方' }).locator('select'); await select.waitFor(); eq(await select.locator('option').allInnerTexts(), ['希望の日時を送ってもらう', '空いている時間から選んでもらう'], '選べるもの'); is(await p.getByText('その場で予約が決まります。').isVisible(), '説明'); is(await p.locator('label', { hasText: '送信ボタンの文字' }).count() === 0, '使わない項目が出ている');
  await select.selectOption('simple'); await p.locator('label', { hasText: '送信ボタンの文字' }).waitFor(); is(await p.getByText('お店が空きを確かめて、返事をします。').isVisible(), '説明が替わらない'); await select.selectOption('schedule');
});
await check('公開の準備：受け付けが始まっていないことを知らせて、予約管理へ案内する。始めて戻ると、済みになる', async () => {
  await p.getByRole('button', { name: '保存', exact: true }).first().click(); await p.waitForFunction(() => /\d に保存/.test(document.body.innerText)); await p.locator('button', { hasText: '公開の準備' }).first().click(); await p.getByText('予約の受け付けが、始まっていません').waitFor(); is((await p.locator('[data-ready-booking]').getAttribute('href')).includes(`/laruHP/booking/schedule?siteId=${ID}`), '行き先'); await p.screenshot({ path: `${OUT}/4-ready.png` });
  const now = (await api(`/api/sites/${ID}/schedule`)).json; const r = await api(`/api/sites/${ID}/schedule`, 'PUT', { config: { ...now.config, enabled: true }, version: now.version }); is(r.status === 200, `受け付けを始める ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.getByText('予約を受け付けている').waitFor(); is(await p.getByText('予約の受け付けが、始まっていません').count() === 0, '知らせが残っている');
});
await check('保存した中身：予約の欄は 1 つ。文・色は、そのまま', async () => {
  const saved = (await site()).blocks_json.pages; eq(saved.map((x) => x.blocks.filter((y) => y.type === 'booking').length), [0, 1], '予約の欄の数'); const d = saved[1].blocks.find((x) => x.type === 'booking').data; eq([d.mode, d.heading, d.buttonColor], ['schedule', 'ご予約', '#8a6a43'], '中身');
});
await check('公開すると、お客さまが予約のページへ行ける', async () => {
  const pub = (await api(`/api/sites/${ID}/publish`, 'POST', {})).json, slug = pub.slug ?? made.slug, q = await ctx.newPage(); await q.goto(`${API}/hp/${slug}/yoyaku`); await q.locator('a', { hasText: '空き時間を見て予約する' }).click(); await q.waitForURL(/\/reserve/); await q.locator('button[data-day]').first().waitFor(); await q.screenshot({ path: `${OUT}/5-reserve.png` }); await q.close();
});
await check('前の「固定枠」を使っているサイトには、入口が残る。その節では、選び直すまで「以前の固定枠」も見える', async () => {
  const s = await site(), old = s.blocks_json; old.pages[1].blocks.find((x) => x.type === 'booking').data.mode = 'calendar'; const r = await api(`/api/sites/${ID}`, 'PUT', { blocks_json: old }); is(r.status === 200, `${r.status}`); await manager(); await p.getByRole('link', { name: '以前の固定枠' }).waitFor();
  await p.goto(`${API}/laruHP/studio?siteId=${ID}`); await p.locator('.pl').waitFor(); await p.locator('.pl-open').nth(1).click(); await p.locator('.se-block-heading', { hasText: '「ご予約」の中身' }).waitFor(); await p.locator('.se-block-select', { hasText: '予約' }).nth(1).click(); const select = p.locator('label', { hasText: '予約の受け方' }).locator('select'); await select.waitFor(); eq(await select.locator('option').allInnerTexts(), ['希望の日時を送ってもらう', '空いている時間から選んでもらう', '以前の固定枠カレンダー'], '選べるもの');
});
await p.goto(`${API}/laruHP/dashboard`); await wipe();
await check('画面のエラーが出ていない', async () => { is(!errors.length, errors.slice(0, 3).join(' / ')); });
await b.close();
console.log(`\n${good} OK / ${ng.length} NG｜${OUT}`);
process.exit(ng.length ? 1 : 0);
