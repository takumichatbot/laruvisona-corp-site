#!/usr/bin/env node
/*
  LARU アカウントのログイン（アプリの中で完結する形・2026-12-15）を、iOS シミュレーター／Android エミュレーターの本物のアプリで確かめる。
  Mac で、run-laru-native.sh から呼ぶ。アプリは debug-local・VITE_AUTH_MODE=laru のビルドで、偽物の larubot（隔離環境 v2）に向ける。
  本番には一切つながない。HP の API を使うサイトの編集・公開は laru-site-check.mjs（HP のつなぎ替えのあと）。

    node laru-login-check.mjs --platform ios --udid <UDID> --app <App.app> --out <結果> --larubot http://127.0.0.1:9810
    node laru-login-check.mjs --platform android --serial <emulator-5554> --apk <app-debug.apk> --out <結果> --larubot http://127.0.0.1:9810
    node laru-login-check.mjs --platform web --url http://127.0.0.1:4180/ --out <結果> --larubot http://127.0.0.1:9810
      … 同じ通しをブラウザ（Playwright の Chromium）で。Mac へ渡す前に、画面の流れだけを先に確かめる用。
        偽物の larubot は CORS を出さない（ネイティブは CapacitorHttp で CORS を通らない）ので、このときだけ Chromium の同一オリジンの制限を外す。

  画面の操作は、debug-local のビルドにだけ入る操作口（mobile/src/devdriver.ts）へ決めた操作を送る（127.0.0.1:5559）。
  確かめること：ログイン・会社の切り替え・起動し直してもログインのまま（Keychain／Keystore とネイティブの HTTP での更新）・
  ログアウト（端末から消える）・二要素・新規登録・パスワードの再設定・アカウントの削除
*/
import { createHarness, parseArgs } from './laru-harness.mjs';

const argv = parseArgs();
const LARUBOT = argv.larubot || 'http://127.0.0.1:9810';
const H = await createHarness(argv, 'laru-login');
const { PLATFORM, step, shot, relaunch, cmd, wait, waitText, fill, click, waitConnected, dev } = H;
const larubot = async (p, init) => { const r = await fetch(`${LARUBOT}${p}`, init); const t = await r.text(); return t ? JSON.parse(t) : null; };
const mailCode = async (email) => (await larubot(`/__test/codes?email=${encodeURIComponent(email)}`)).code;

/* ── 通し ── */
await larubot('/__test/reset', { method: 'POST' });
await dev.install();
await dev.launch();
await step('起動：アプリが操作口につながる（LARU アカウントのビルド）', async () => (await waitConnected()).platform === PLATFORM);
await step('ログイン画面：新規登録とパスワードの再設定がアプリの中にある', async () => { await wait('[data-testid="signup-open"]'); await wait('[data-testid="reset-open"]'); return true; });
await shot('01-login');

const LOGIN_SUBMIT = 'form.login-form button[type="submit"]';
async function login(email, password) {
  await wait('#email'); await fill('#email', email); await fill('#password', password); await click(LOGIN_SUBMIT);
}
await step('ログイン：メールとパスワードで入れる（ネイティブの HTTP で larubot へ・PKCE）', async () => {
  await login('owner@example.com', 'Passw0rd-101');
  return cmd('laruSession.inSecureStore').then(() => true);
});
await step('はじめのログイン：ホームより先に「AI に送る内容」（送る内容・送り先・同意）を聞く', async () => {
  await wait('[data-testid="ai-first"]', 30000);
  await waitText('[data-testid="ai-notice"]', 'Anthropic（Claude）');
  await shot('01b-ai-notice');
  await H.answerAi();
  await wait('[data-testid="account-top"]', 30000);
  return cmd('laruSession.inSecureStore');
});
await step('アカウント：今の会社が出る（larubot の会社の一覧）', async () => {
  await click('[data-testid="account-top"]');
  await waitText('[data-testid="company-current"]', '見本の会社');
  return true;
});
await shot('02-account');
await step('会社の切り替え：見本の会社B（メンバー）に替わる', async () => {
  await click('[data-testid="company-cmp_b"]');
  await wait('[data-testid="account-top"]', 30000);
  await click('[data-testid="account-top"]');
  await waitText('[data-testid="company-current"]', '見本の会社B');
  return waitText('[data-testid="company-current"]', 'メンバー');
});
await step('起動し直してもログインのまま（Keychain／Keystore の更新トークンで、ネイティブの HTTP で更新）', async () => {
  await relaunch();
  await wait('[data-testid="account-top"]', 30000);
  await click('[data-testid="account-top"]');
  return waitText('[data-testid="company-current"]', '見本の会社B');
});
await step('ログアウト：larubot で取り消し、端末から消える', async () => {
  await click('[data-testid="logout"]');
  await waitText('[data-testid="login-message"]', 'ログアウトしました', 30000);
  return (await cmd('laruSession.inSecureStore')) === false;
});
await step('二要素：確認コードの画面を通ってログインする', async () => {
  await login('otp@example.com', 'Passw0rd-102');
  await wait('#otp', 30000);
  await shot('03-otp');
  await fill('#otp', '123456');
  await click('#otp-error ~ button[type="submit"], form.login-form button[type="submit"]');
  await H.answerAi(false);
  await wait('[data-testid="account-top"]', 30000);
  await click('[data-testid="account-top"]');
  await wait('[data-testid="logout"]');
  await click('[data-testid="logout"]');
  return waitText('[data-testid="login-message"]', 'ログアウトしました', 30000);
});
await step('パスワードの再設定：確認コードで変え、新しいパスワードで入れる', async () => {
  await click('[data-testid="reset-open"]');
  await wait('#reset-email'); await fill('#reset-email', 'otp@example.com');
  await click('form button[type="submit"]');
  await wait('#reset-code', 30000);
  await fill('#reset-code', await mailCode('otp@example.com'));
  await fill('#reset-password', 'Passw0rd-102b');
  await click('form button[type="submit"]');
  await waitText('[data-testid="login-message"]', 'パスワードを変えました', 30000);
  await login('otp@example.com', 'Passw0rd-102b');
  await wait('#otp', 30000);
  return true;
});
await step('新規登録：メールの確認コードのあと、アカウントと会社ができてログインした状態になる', async () => {
  await relaunch();
  await wait('[data-testid="signup-open"]', 30000);
  await click('[data-testid="signup-open"]');
  await wait('#su-name');
  await fill('#su-name', '新規 一郎'); await fill('#su-company', '新しい会社'); await fill('#su-email', 'new@example.com'); await fill('#su-password', 'Passw0rd-new1');
  await click('#su-agree');
  await shot('04-signup');
  await click('form.login-form button[type="submit"]');
  await wait('#su-code', 30000);
  await fill('#su-code', await mailCode('new@example.com'));
  await click('form.login-form button[type="submit"]');
  await H.answerAi();
  await wait('[data-testid="account-top"]', 30000);
  await click('[data-testid="account-top"]');
  return waitText('[data-testid="company-current"]', '新しい会社');
});
await step('アカウントの削除：消えるもの（会社ごと）を見せ、パスワードと「削除します」で消す', async () => {
  await click('[data-testid="delete-start"]');
  await waitText('[data-testid="delete-scope"]', '新しい会社', 30000);
  await shot('05-delete');
  await fill('#del-password', 'Passw0rd-new1');
  await fill('#delete-confirm', '削除します');
  await click('[data-testid="delete-final"]');
  await waitText('[data-testid="login-message"]', 'アカウントを削除しました', 30000);
  return (await cmd('laruSession.inSecureStore')) === false;
});
await step('削除したアカウントでは、もうログインできない', async () => {
  await login('new@example.com', 'Passw0rd-new1');
  await waitText('form.login-form [role="alert"]', 'メールアドレスまたはパスワードが正しくありません', 30000);
  return true;
});

await H.finish();
