#!/usr/bin/env node
/*
  LARU アカウントの形のアプリで、HP のサイトを編集・公開する流れを、つなぎ替えた HP の API（LARUHP_ACCOUNTS=larubot）と通しで確かめる（2026-12-15）。
  隔離環境 v2（新しい DB・PostgREST・偽物の larubot・S3 の代わり）と、その上で立てた HP サービス（Next）に向ける。本番には一切つながない。

    node laru-site-check.mjs --platform web --url http://127.0.0.1:4180/ --larubot http://127.0.0.1:9810 --site-a <ID> --site-b <ID> --out <結果>
    （ios・android は laru-login-check.mjs と同じ引数）

  見本（tools/isolated/v2/seed-app.mjs が置く）：偽物の larubot の見本の人 owner@example.com（見本の会社の admin・見本の会社B の member）。
    サイト A … 見本の会社（cmp_test）のサイト。会社の契約あり（公開できる）
    サイト B … 見本の会社B（cmp_b）のサイト
  確かめること：ログインすると今の会社のサイトだけが出る・保存（画面の会社 X-LARU-CID つき）・起動し直しても保存した内容・
  公開（admin・会社の契約）・会社を切り替えるとその会社のサイトだけ・member は保存できるが公開は断られる
*/
import { createHarness, parseArgs } from './laru-harness.mjs';

const argv = parseArgs();
const LARUBOT = argv.larubot || 'http://127.0.0.1:9810';
const SITE_A = argv['site-a'];
const SITE_B = argv['site-b'];
if (!SITE_A || !SITE_B) { console.error('--site-a と --site-b（seed-app.mjs の出力）を指定してください'); process.exit(2); }
const H = await createHarness(argv, 'laru-site');
const { PLATFORM, step, shot, relaunch, cmd, wait, waitText, fill, click, waitConnected, dev } = H;
await fetch(`${LARUBOT}/__test/reset`, { method: 'POST' });

const TXT1 = `会社のサイトを、アプリから保存した文章（${Date.now() % 100000}）`;
const TXT2 = 'メンバーが保存した文章';
const site = (id) => `[data-site="${id}"]`;
/** ホームのサイト → サイトのホーム → 編集の画面 */
const openEditor = async (id) => {
  await click(site(id));
  for (let i = 0; i < 40; i++) {
    const at = ((await cmd('look')).labels ?? []).findIndex((x) => x.startsWith('編集する'));
    if (at >= 0) return cmd('click', { sel: 'main button', n: at });
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('サイトのホームに「編集する」が出ない');
};
const FIELD = '[data-field="b-about:text"]';

await dev.install();
await dev.launch();
await step('起動：アプリが操作口につながる（LARU アカウントのビルド）', async () => (await waitConnected()).platform === PLATFORM);

await step('ログインすると、いまの会社（見本の会社）のサイトだけがホームに出る（HP の API が LARU アカウントを受ける）', async () => {
  await wait('#email', 30000);
  await fill('#email', 'owner@example.com'); await fill('#password', 'Passw0rd-101');
  await click('form.login-form button[type="submit"]');
  await H.answerAi();
  await wait('[data-testid="home"]', 30000);
  await wait(site(SITE_A), 30000);
  return (await cmd('count', { sel: site(SITE_B) })) === 0;
});
await shot('01-home');

await step('保存：本文を変えて保存できる（admin。画面の会社を付けて送る）', async () => {
  await openEditor(SITE_A);
  await wait('[data-testid="save-status"]', 30000);
  await fill(FIELD, TXT1);
  await click('[data-testid="save"]');
  await waitText('[data-testid="save-status"]', '保存済み', 30000);
  return true;
});

await step('起動し直しても、保存した本文が出る（サーバーに保存されている）', async () => {
  await relaunch();
  await wait(site(SITE_A), 30000);
  await openEditor(SITE_A);
  await wait(FIELD, 30000);
  const v = await cmd('value', { sel: FIELD });
  return v === TXT1 || `本文が違う：${v}`;
});

await step('公開：会社の契約があれば、admin は公開できる', async () => {
  await waitText('[data-testid="save-status"]', '保存済み', 30000);
  await click('[data-testid="publish"]');
  await waitText('[data-testid="publish-note"]', '公開しました', 30000);
  return true;
});
await shot('02-published');

await step('会社を切り替えると、その会社（見本の会社B・メンバー）のサイトだけが出る', async () => {
  await click('[data-testid="account-top"]');
  await wait('[data-testid="company-cmp_b"]', 30000);
  await click('[data-testid="company-cmp_b"]');
  await wait(site(SITE_B), 30000);
  return (await cmd('count', { sel: site(SITE_A) })) === 0;
});

await step('member：保存はできるが、公開は「管理者だけ」と断られる', async () => {
  await openEditor(SITE_B);
  await wait('[data-testid="save-status"]', 30000);
  await fill(FIELD, TXT2);
  await click('[data-testid="save"]');
  await waitText('[data-testid="save-status"]', '保存済み', 30000);
  await click('[data-testid="publish"]');
  await waitText('[data-testid="publish-note"]', '管理者', 30000);
  return true;
});
await shot('03-member');

await step('ログアウト', async () => {
  await click('[data-testid="account-top"]');
  await wait('[data-testid="logout"]', 20000);
  await click('[data-testid="logout"]');
  await waitText('[data-testid="login-message"]', 'ログアウトしました', 30000);
  return true;
});

await H.finish();
