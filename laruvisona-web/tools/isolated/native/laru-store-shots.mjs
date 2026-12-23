#!/usr/bin/env node
/*
  App Store の写真の「中の画面」を撮る（2026-12-23）。本物の iOS の部品（シミュレーター）で撮り、見出しと枠は mobile/store/compose-screenshots.mjs で付ける。
  larubot は偽物（fake-larubot.mjs）、HP の API は控えた答え（hp-replay.mjs）。前もって store-sample.mjs で見本を整えて控えておく。本番には一切つながない。
    node laru-store-shots.mjs --platform ios --udid <UDID> --app <App.app> --out <結果> --larubot http://127.0.0.1:9810
    node laru-store-shots.mjs --platform web --url http://127.0.0.1:4181/ --out <結果> --larubot http://127.0.0.1:9810   … HP の答えを控えるとき・流れの確かめ
*/
import { createHarness, parseArgs, sleep } from './laru-harness.mjs';

const argv = parseArgs();
const LARUBOT = argv.larubot || 'http://127.0.0.1:9810';
const H = await createHarness(argv, 'laru-store');
const { step, wait, fill, click, cmd, waitConnected, dev } = H;
const larubot = (p, b) => fetch(`${LARUBOT}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b ?? {}) }).then((r) => r.json());
await larubot('/__test/reset'); await larubot('/__test/app-data', { reply: true, chatOps: true, sampleCompany: false, articleEdit: true, publish: true }); await larubot('/__test/app-screens', { enabled: true, examples: 'reply30' });

let n = 0;
const settle = async () => { await sleep(300); for (let i = 0; i < 60; i++) { if (!(await cmd('look')).loading) break; await sleep(200); } await sleep(argv.platform === 'web' ? 400 : 1200); };
const shot = async (name) => { await cmd('blur'); await settle(); await dev.shot(`${String(++n).padStart(2, '0')}-${name}`); };
const tab = async (t) => { await click(`nav.tabbar button[data-tab="${t}"]`); await settle(); };
const back = async () => { await click('[data-testid="nav-back"]'); await sleep(400); if (await cmd('count', { sel: '[data-testid="confirm-ok"]' })) await click('[data-testid="confirm-ok"]'); await settle(); };
const row = async (label) => { const at = (await cmd('look')).labels.findIndex((x) => x.startsWith(label)); if (at < 0) throw new Error(`「${label}」が無い`); await cmd('click', { sel: 'main button', n: at }); await settle(); };

await dev.install(); await dev.launch();
await step('ログイン', async () => {
  await waitConnected(120000); await wait('#email'); await fill('#email', 'owner@example.com'); await fill('#password', 'Passw0rd-101'); await click('form.login-form button[type="submit"]');
  await H.answerAi(); await wait('[data-testid="home-summary"]', 60000); await settle();
  // 「通知を受け取る」の案内は、しまってから撮る（一度しまうと、もう出ない）
  for (let i = 0; i < 12; i++) { if (await cmd('count', { sel: '[data-testid="push-offer-later"]' })) { await click('[data-testid="push-offer-later"]'); break; } await sleep(500); }
  await shot('home'); return true;
});
await step('電話', async () => { await tab('call'); await wait('[data-testid="reception-row"]'); await shot('call'); await click('[data-testid="reception-row"]'); await wait('[data-testid="reception-summary"]'); await shot('call-reception'); await back(); return true; });
await step('チャット', async () => { await tab('chat'); await wait('[data-testid="conversation-row"]'); await click('[data-testid="conversation-row"]'); await wait('[data-testid="chat-ops"]'); await shot('chat'); await back(); return true; });
await step('HP', async () => {
  await tab('hp'); await shot('hp');
  await row('編集する'); await wait('.photo img', 30000); await sleep(1500); await shot('hp-edit'); await back();
  await tab('hp'); await row('プレビュー'); await sleep(argv.platform === 'web' ? 1500 : 4000); await dev.shot(`${String(++n).padStart(2, '0')}-hp-preview`); await click('[data-testid="preview-overlay"] button'); await settle();
  await row('予約管理'); await shot('hp-booking'); return true;
});
await step('SEO', async () => { await tab('seo'); await wait('[data-testid="article-row"]'); await shot('seo'); await click('[data-testid="article-row"]'); await wait('[data-testid="article"]'); await shot('seo-article'); return true; });
await H.finish();
