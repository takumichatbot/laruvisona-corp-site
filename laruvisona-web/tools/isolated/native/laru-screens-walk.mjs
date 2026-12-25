#!/usr/bin/env node
/*
  メニューから開ける画面を全部開いて、写真を撮る（2026-12-22）。本物の iOS の部品（WebKit・安全領域・キーボードの上のバー）で見るための通し。
  larubot は偽物（隔離環境 v2 の fake-larubot.mjs）、HP の API は控えた答え（hp-replay.mjs）。本番には一切つながない。
  HP は、タブの最初の画面のボタンを上から順に押して回る（控えた答えなので、何も変わらない）。

    node laru-screens-walk.mjs --platform ios --udid <UDID> --app <App.app> --out <結果> --larubot http://127.0.0.1:9841 [--tag iphone] [--tabs chat,call,seo,hp,account] [--dark] [--brief] [--push]
    node laru-screens-walk.mjs --platform web --url http://127.0.0.1:4180/ --out <結果> --larubot http://127.0.0.1:9810   … ブラウザで（HP の答えを控えるとき・流れの確かめ）
  --push：通知を受け取る端末のつもりで、アカウントの画面の通知の欄を見る
  --brief：上の写真だけ（下まで送った写真を撮らない）
  --jump 15：下まで送った所から次の画面を開く・戻るを 15 回くり返して、開いた画面が頭から出るかだけを見る（--tabs none と一緒に）
*/
import { createHarness, parseArgs, sleep } from './laru-harness.mjs';

const argv = parseArgs();
const LARUBOT = argv.larubot || 'http://127.0.0.1:9810'; const tag = argv.tag || argv.platform; const TABS = (argv.tabs || 'chat,call,seo,hp,account').split(',');
const H = await createHarness(argv, 'laru-screens');
const { step, wait, fill, cmd, tryCmd, waitConnected, dev, log, check } = H;
const larubot = (p, b) => fetch(`${LARUBOT}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b ?? {}) }).then((r) => r.json());
await larubot('/__test/reset'); await larubot('/__test/app-data', { reply: true, chatOps: true, sampleCompany: false, articleEdit: true, publish: true }); await larubot('/__test/app-screens', { enabled: true, examples: 'reply32' });

let n = 0; const wide = []; const bad = []; const low = [];
const look = () => cmd('look');
const KNOWN = /予約台帳につながりません/;   // larubot の例の中に、わざと入っている「つながらない」の文
const settle = async () => { await sleep(250); for (let i = 0; i < 60; i++) { const s = await look(); if (!s.loading) { await sleep(150); return s; } await sleep(200); } return look(); };
// エミュレーターは描くのが遅い（入りの動きの途中が写る）ので、Android は長めに待つ
const shoot = async (name) => { await sleep(argv.platform === 'web' ? 60 : argv.platform === 'android' ? 700 : 300); await dev.shot(`${tag}-${String(++n).padStart(3, '0')}-${name.replace(/[^\w.-]+/g, '_')}`); };
/** 今の画面を撮る（長い画面は、下まで送ったところも） */
async function keep(name) {
  const s = await settle();
  if (s.wide) wide.push(name);
  if (!s.sheet && s.y > 2) low.push(`${name}（${s.y}）`);
  const b = s.bad.filter((x) => !KNOWN.test(x)); if (b.length) bad.push(`${name}：${b[0]}`);
  await shoot(name);
  if (!argv.brief && !s.sheet && s.height > s.view + 60) { await cmd('scrollEnd'); await shoot(`${name}-end`); }
  return s;
}
const click = (sel, i) => cmd('click', i ? { sel, n: i } : { sel });
const closeSheet = async () => { if ((await look()).sheet) { await cmd('escape'); await sleep(300); } };
const sure = async () => { if (await cmd('count', { sel: '[data-testid="confirm-ok"]' })) { await click('[data-testid="confirm-ok"]'); await sleep(200); } };
const back = async () => { await closeSheet(); if ((await look()).back) { await click('[data-testid="nav-back"]'); await sleep(150); await sure(); } return settle(); };
const toTab = async (t) => { await click(`nav.tabbar button[data-tab="${t}"]`); await sleep(150); await sure(); return settle(); };
// 見出しの「メニュー」は、larubot のメニューを読み終えてから出る
const toMenu = async (t) => { await toTab(t); await wait('[data-testid="svc-menu-top"]', 15000); await click('[data-testid="svc-menu-top"]'); return settle(); };

await dev.install(); await dev.launch();
await step('起動', async () => { await waitConnected(120000); await wait('#email'); return true; });
await step('ログイン', async () => {
  await fill('#email', 'owner@example.com'); await fill('#password', 'Passw0rd-101'); await click('form.login-form button[type="submit"]');
  await H.answerAi(); await wait('[data-testid="home-summary"]', 60000);
  if (argv.dark) { await click('[data-testid="account-top"]'); await settle(); await click('[data-testid="theme-dark"]'); await click('[data-testid="nav-back"]'); }
  log(`  文字の大きさ：${await cmd('attr', { sel: 'html', name: 'style' })}・${(await cmd('attr', { sel: 'html', name: 'data-text' })) ?? 'ふつう'}`);
  await keep('home'); return true;
});
for (const t of TABS.filter((x) => ['chat', 'call', 'seo'].includes(x))) {
  await step(`${t} の画面`, async () => {
    await toTab(t); await keep(t);
    const first = { chat: '[data-testid="conversation-row"]', call: '[data-testid="reception-row"]', seo: '[data-testid="article-row"]' }[t];
    if (await cmd('count', { sel: first })) { await click(first); await keep(`${t}-first`); await back(); }
    let s = await toMenu(t); await keep(`${t}-menu`);
    for (const name of s.menu) {
      const r = await tryCmd('click', { sel: `[data-testid="menu-item"][data-screen="${name}"]` }); if (r?.error) { bad.push(`${name}：開けない（${r.error}）`); await toMenu(t); continue; }
      s = await keep(name);
      if (s.sheet) await closeSheet();
      else if (s.rows) { await click('main button[data-testid="screen-row"]'); const r2 = await settle(); if (r2.sheet || r2.h1 !== s.h1) { await keep(`${name}-row`); if (r2.sheet) await closeSheet(); else await back(); } }
      for (let i = 0; i < 4 && !(await look()).menu.length; i++) await back();
      if (!(await look()).menu.length) await toMenu(t);
    }
    return true;
  });
}
if (TABS.includes('hp')) await step('hp の画面', async () => {
  // 最初の画面のボタンを、文字で覚えて 1 つずつ押す（問い合わせを開くと案内が消えるなど、番号はずれることがある）
  const s0 = await toTab('hp'); await keep('hp'); const seen = new Set([s0.h1]); const done = new Set();
  for (let i = 0; i < 80; i++) {
    const at = (await look()).labels.findIndex((x) => !done.has(x)); if (at < 0) break;
    const label = (await look()).labels[at]; done.add(label);
    // 外のブラウザを開くボタンは、ここでは押さない（本物の端末では、アプリが裏に回って WebView が止まる。開いて戻る確かめは laru-android-check.mjs）
    if (argv.platform !== 'web' && /^サイトを見る/.test(label)) { log(`  HP ${at} 「${label}」は押さない（外のブラウザが開く）`); continue; }
    if ((await tryCmd('click', { sel: 'main button', n: at }))?.error) { bad.push(`HP の「${label}」：押せない`); continue; }
    // それでも、ほかのアプリが前に出たら（Android）、戻るボタンで戻してから続ける
    if (dev.front && !dev.front()) { log(`  HP ${at} 「${label}」：ほかのアプリが前に出た（戻します）`); for (let k = 0; k < 3 && !dev.front(); k++) { dev.back(); await sleep(1200); } if (!dev.front()) await dev.launch(); await sleep(800); }
    const s = await settle();
    if (s.preview) { await keep('hp-preview'); await click('[data-testid="preview-overlay"] button'); await settle(); continue; }
    if (s.sheet) { await keep(`hp-sheet-${i}`); await closeSheet(); continue; }
    if (s.h1 !== s0.h1 && !seen.has(s.h1)) {
      seen.add(s.h1); await keep(`hp-${i}`); log(`  HP ${i} ${s.h1}`);
      if (s.rows) { await click('main button[data-testid="screen-row"]'); const r = await settle(); if (r.sheet || r.h1 !== s.h1) { await keep(`hp-${i}-row`); if (r.sheet) await closeSheet(); else await back(); } }
      // 切り替え（予約一覧・受付の設定 など）は、ほかの札も開いて、その 1 つめの行も見る
      for (let t = 1; t < s.tabs; t++) {
        await cmd('scrollY', { n: 0 });   // 切り替えは画面の上にある。使う人と同じく、上へ戻してから押す（下まで送ったままだと、その場で切り替わるので「頭から出ない」と数えてしまう）
        if ((await tryCmd('click', { sel: '[data-testid="screen-tabs"] button', n: t }))?.error) break;
        const s2 = await keep(`hp-${i}-tab-${t}`);
        for (let k = 0; k < Math.min(s2.rows, 6); k++) {
          if ((await tryCmd('click', { sel: 'main button[data-testid="screen-row"]', n: k }))?.error) break;
          const r = await settle(); if (r.sheet || r.h1 !== s.h1) { await keep(`hp-${i}-tab-${t}-${k}`); if (r.sheet) await closeSheet(); else await back(); }
        }
      }
    }
    // 最初の画面へ：編集の画面のように下のタブが無い所は「戻る」で、ほかはタブで
    for (let k = 0; k < 4; k++) { const e = await look(); if (e.h1 === s0.h1 && !e.back) break; if (e.back) await back(); else await toTab('hp'); }
  }
  return true;
});
if (TABS.includes('account')) await step('アカウントの画面', async () => {
  await toTab('home'); await click('[data-testid="account-top"]'); let s = await keep('account');
  // 通知の欄（--push：この端末で受け取るにしてあるつもりで、種類ごとの切り替えまで見る）
  if (argv.push) {
    const who = (await cmd('prefs.keys')).map((k) => /^laruhp\.app\.ai[^:]*:(.+)$/.exec(k)?.[1]).find(Boolean);
    if (who) { await cmd('prefs.pushOptIn', { value: who }); await back(); await click('[data-testid="account-top"]'); s = await settle(); }
    for (const id of ['push-enable', 'push-kind-hp_order']) if (await cmd('count', { sel: `[data-testid="${id}"]` })) { await cmd('scrollTo', { sel: `[data-testid="${id}"]` }); await shoot(`account-${id}`); } else bad.push(`通知の欄に ${id} が無い`);
    await cmd('click', { sel: '[data-testid="push-kind-hp_order"]' }); await sleep(600);
    if (await cmd('attr', { sel: '[data-testid="push-kind-hp_order"]', name: 'aria-checked' }) !== 'false') bad.push('通知の種類を切り替えられない');
    await shoot('account-push-muted');
  }
  for (const name of s.menu) { await click(`[data-testid="menu-item"][data-screen="${name}"]`); await keep(name); await back(); }
  for (const id of ['open-plans', 'open-plans-call', 'open-plans-bot', 'open-plans-seo']) {
    await click(`[data-testid="${id}"]`); await keep(id); await back();
    if (!await cmd('count', { sel: '[data-testid="contracts"]' })) bad.push(`${id}：戻っても、アカウントの画面にならない`);
  }
  return true;
});
if (argv.jump) await step(`下まで送った所から開いても、頭から出る（${argv.jump} 回）`, async () => {
  await toTab('home'); await click('[data-testid="account-top"]'); await settle(); const hits = []; let count = 0;
  for (let i = 0; i < Number(argv.jump); i++) for (const name of ['account.notifications', 'account.notify_channels', 'account.notify_channel']) {
    await cmd('scrollEnd'); await click(`[data-testid="menu-item"][data-screen="${name}"]`);
    const s = await settle(); count++;
    if (s.y > 2) { hits.push(`${name}:${s.y}`); if (hits.length <= 3) await shoot(`jump-${i}-${name}`); }
    await cmd('scrollEnd'); await back();
  }
  log(`  開いた ${count} 回・頭でなかった ${hits.length} 回 ${hits.slice(0, 8).join(' ')}`);
  return hits.length === 0;
});
check('開いた画面は、頭から出る', low.length === 0, low);
check('横にはみ出す画面が無い', wide.length === 0, wide);
check('読めない・エラーの言葉が無い', bad.length === 0, bad);
log(`写真 ${n} 枚`);
await H.finish();
