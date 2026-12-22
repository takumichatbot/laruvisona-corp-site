#!/usr/bin/env node
// アプリ（隔離環境・debug-local のビルド）の、ログインまわりの欄を通す。2026-12-22
//   env-up（偽の larubot 9810・アプリ 4180）のあと： OUT=/tmp/laru-app-check node tools/isolated/v2/app-login-check.mjs
// パスワードの目のマーク・確認コードの欄（数字だけ・取り違えの案内）・決め直しのメールを送れなかったときに先へ進まない・決め直してログインできる
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const APP = process.env.APP ?? 'http://127.0.0.1:4180/'; const LARUBOT = process.env.LARUBOT ?? 'http://127.0.0.1:9810'; const OUT = process.env.OUT ?? '/tmp/laru-app-check';
fs.mkdirSync(OUT, { recursive: true });
let ok = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); ok++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 300)}`); } };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };
const b = await chromium.launch({ args: ['--disable-web-security'] });
const open = async () => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', reducedMotion: 'reduce' }); const p = await c.newPage(); await p.goto(APP, { waitUntil: 'load' }); await p.locator('#password').waitFor(); return p; };
const EMAIL = 'otp@example.com';

await check('ログイン：目のマークで、入れた文字が見える・隠れる。文字の位置は変わらない。長いパスワードも全部入る', async () => {
  const p = await open(); const f = p.locator('#password'), eye = p.getByRole('button', { name: '入れた文字を見せる' });
  await f.click(); await p.keyboard.type('Abcdefgh-1234567890-xyz');
  eq([await f.getAttribute('type'), (await f.inputValue()).length], ['password', 23], '初めは隠れている');
  await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft');
  await eye.click();
  eq([await f.getAttribute('type'), await eye.getAttribute('aria-pressed')], ['text', 'true'], '見える');
  await p.waitForTimeout(100);
  eq(await f.evaluate((el) => [document.activeElement === el, el.selectionStart]), [true, 21], 'キーボードと文字の位置');
  await p.screenshot({ path: `${OUT}/login-eye.png` });
  await p.locator('#email').fill('nobody@example.com');
  await p.getByRole('button', { name: 'ログイン', exact: true }).click();
  await p.locator('.login-form .note.error').waitFor();
  eq(await f.getAttribute('type'), 'password', '送るときは隠す');
  await p.context().close();
});

await check('パスワードの決め直し：メールを送れなかったときは、先へ進まない（送れなかったと書く）', async () => {
  const p = await open();
  await p.route('**/api/app/v1/auth/password/forgot', (r) => r.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"forbidden"}' }));
  await p.locator('#email').fill(EMAIL);
  await p.getByTestId('reset-open').click();
  await p.getByRole('button', { name: '確認コードを送る' }).click();
  await p.locator('[data-testid="reset-status"]:not([hidden])').waitFor();
  eq(await p.locator('#reset-code').count(), 0, 'コードの画面へ進んでいない');
  await p.context().close();
});

await check('パスワードの決め直し：コードの欄は数字だけ。文字を入れると、下の欄に入れるように書く。決め直したら、新しいパスワードで入れる', async () => {
  const p = await open();
  await p.locator('#email').fill(EMAIL);
  await p.getByTestId('reset-open').click();
  await p.getByRole('button', { name: '確認コードを送る' }).click();
  const code = p.locator('#reset-code'); await code.waitFor();
  await code.click(); await p.keyboard.type('NewPass-99');
  await p.getByTestId('reset-mix').waitFor();
  await p.screenshot({ path: `${OUT}/reset-mix.png` });
  await code.fill('');
  const sent = String((await (await fetch(`${LARUBOT}/__test/codes?email=${encodeURIComponent(EMAIL)}`)).json()).code ?? '');
  if (!/^\d{6}$/.test(sent)) throw new Error(`メールのコードを読めない（${sent}）`);
  await code.fill(` ${sent.slice(0, 3)} ${sent.slice(3)} `);   // 空白を付けて貼っても読める
  eq(await code.inputValue(), sent, '空白を取る');
  eq(await p.getByTestId('reset-mix').isVisible(), false, '数字なら、案内は消える');
  await p.locator('#reset-password').fill('Passw0rd-102-new-long-one');
  await p.getByTestId('reset-password-eye').click();
  await p.screenshot({ path: `${OUT}/reset-code.png` });
  await p.getByRole('button', { name: 'パスワードを変える' }).click();
  await p.getByTestId('login-message').waitFor();
  eq(await p.locator('#email').inputValue(), EMAIL, 'ログインの画面に、メールアドレスが入っている');
  await p.locator('#password').fill('Passw0rd-102-new-long-one');
  await p.getByRole('button', { name: 'ログイン', exact: true }).click();
  await p.locator('#otp').waitFor();   // 新しいパスワードで通り、二段階認証へ
  await p.context().close();
});
await b.close();
console.log(`\n${ok} OK${ng.length ? `／NG ${ng.length}：${ng.join('・')}` : ''}`);
process.exit(ng.length ? 1 : 0);
