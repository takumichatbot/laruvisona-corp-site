#!/usr/bin/env node
/*
  「さがす」とフォームの受付：ホームの虫めがね → 目次 → 言葉でさがす → フォームの受付 → チャットの画面 → HP のメニューの「さがす」→ 対応が必要（2026-12-23）
  本物の iOS の部品（シミュレーター）で、1 画面ずつ撮って見る。決まりは laru-first-walk.mjs と同じ（larubot は偽物・HP の API は控えた答え。本番にはつながない）
    控える ：node hp-replay.mjs record … を動かし、--platform web --url http://127.0.0.1:4181/ --larubot http://127.0.0.1:9810 で 1 回通す
    見る   ：--platform ios --udid <UDID> --app <App.app> --out <結果> --larubot http://127.0.0.1:9810
*/
import { createHarness, parseArgs, sleep } from './laru-harness.mjs';

const argv = parseArgs();
const LARUBOT = argv.larubot || 'http://127.0.0.1:9810';
const H = await createHarness(argv, 'laru-find');
const { step, wait, fill, click, cmd, waitConnected, dev } = H;
const larubot = (p, b) => fetch(`${LARUBOT}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b ?? {}) }).then((r) => r.json());
await larubot('/__test/reset'); await larubot('/__test/app-screens', { enabled: true, examples: 'reply30' }); await larubot('/__test/forms', { on: true, list: argv.list === '1' });

let n = 0; const wide = [];
const settle = async () => { await sleep(300); for (let i = 0; i < 80; i++) { if (!(await cmd('look')).loading) break; await sleep(200); } await sleep(argv.platform === 'web' ? 400 : 1000); };
const shot = async (name) => { const l = await cmd('look'); if (l.wide) wide.push(name); await dev.shot(`${String(++n).padStart(2, '0')}-${argv.tag ?? 'find'}-${name}`); };
const title = async () => (await cmd('text', { sel: 'h1' })) ?? '';
const must = async (want) => { const t = await title(); if (t !== want) throw new Error(`題が「${want}」でない：${t}`); };
const back = async () => { await click('[data-testid="nav-back"]'); await settle(); };
const tab = async (id) => { await click(`nav.tabbar button[data-tab="${id}"]`); await settle(); };
const row = async (label) => { const at = (await cmd('look')).labels.findIndex((x) => x.startsWith(label)); if (at < 0) throw new Error(`「${label}」が無い`); await cmd('click', { sel: 'main button', n: at }); await settle(); };

await dev.install(); await dev.launch();
await step('ログイン', async () => {
  await waitConnected(120000); await wait('#email'); await fill('#email', 'owner@example.com'); await fill('#password', 'Passw0rd-101'); await click('form.login-form button[type="submit"]');
  await H.answerAi(); await wait('[data-testid="home-summary"]', 60000); await settle(); await shot('home'); return true;
});
await step('さがす：目次', async () => { await click('[data-testid="find-open"]'); await settle(); await must('さがす'); await shot('find-index'); await cmd('blur'); await sleep(600); await click('[data-testid="find-hp"] summary'); await settle(); await shot('find-hp'); return true; });
await step('さがす：言葉', async () => {
  await fill('[data-testid="find-input"]', '削除'); await sleep(500); await shot('find-delete');
  await fill('[data-testid="find-input"]', '問い合わせ'); await sleep(500); await shot('find-contact'); await row('フォームの受付'); await must('フォームの受付'); await shot('receipts'); await back(); await must('さがす'); await shot('find-again'); return true;
});
await step('受付が届いた：チャットの画面・ホーム', async () => {
  await larubot('/__test/forms', { add: { form: '2', name: '見本 三郎', text: '屋根の修理の見積もりをお願いします。' } }); await sleep(20500);
  await back(); await sleep(1500); await settle(); await shot('home-new'); await tab('chat'); await shot('chat'); await click('[data-testid="forms-open"]'); await settle(); await must('フォームの受付'); await shot('receipts-new');
  await cmd('click', { sel: 'main [data-testid="screen-row"]', n: 0 }); await settle(); await shot('receipt'); return true;
});
await step('HP のメニューの「さがす」', async () => {
  await tab('hp'); await shot('hp'); await click('[data-testid="title-pick"]'); await sleep(900); await shot('hp-sites'); await click('[data-testid="site-sheet"] [aria-current="true"]'); await sleep(500);
  await click('[data-testid="hp-menu-top"]'); await sleep(1200); await shot('hp-menu');
  await fill('[data-testid="menu-search"]', '消したい'); await sleep(900); await shot('hp-search'); await cmd('blur'); await sleep(500); await row('サイトの複製・削除'); await must('サイトの複製・削除'); await shot('hp-manage'); return true;
});
await step('対応が必要なものを全部見る', async () => { for (const title of ['雨どいの修理の相談', '見積書の再送のお願い']) await larubot('/__test/app-data/reception', { cid: 'cmp_test', title }); await tab('home'); await click('[data-testid="home-todo-rest"]'); await settle(); await must('対応が必要'); await shot('todo'); return true; });
await step('はみ出した画面がない', async () => { if (wide.length) throw new Error(wide.join('、')); return true; });
await H.finish();
