#!/usr/bin/env node
// アプリ（隔離環境・debug-local のビルド）の、ログインまわりの欄を通す。2026-12-22
//   env-up（偽の larubot 9810・アプリ 4180。アプリは VITE_KEEP_SAMPLE=1 でビルド）のあと： OUT=/tmp/laru-app-check node tools/isolated/v2/app-login-check.mjs
//   偽のパスワードを変えるので、終わったら curl -X POST http://127.0.0.1:9810/__test/reset
// パスワードの目のマーク・確認コードの欄（数字だけ・取り違えの案内）・決め直しのメールを送れなかったときに先へ進まない・決め直してログインできる・「この iPhone に保存する」
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const APP = process.env.APP ?? 'http://127.0.0.1:4180/'; const LARUBOT = process.env.LARUBOT ?? 'http://127.0.0.1:9810'; const OUT = process.env.OUT ?? '/tmp/laru-app-check';
fs.mkdirSync(OUT, { recursive: true });
let ok = 0; const ng = [];
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
const check = async (name, fn) => { if (ONLY && !name.includes(ONLY)) return; try { await fn(); ok++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 300)}`); } };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };
const b = await chromium.launch({ args: ['--disable-web-security'] });
const open = async () => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', reducedMotion: 'reduce' }); const p = await c.newPage(); await p.goto(APP, { waitUntil: 'load' }); await p.locator('#password').waitFor(); return p; };
const EMAIL = 'otp@example.com', NEW_OTP_PW = 'Passw0rd-102-new-long-one';   // この確かめの途中で決め直すパスワード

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
  await p.locator('#reset-password').fill(NEW_OTP_PW);
  await p.getByTestId('reset-password-eye').click();
  await p.screenshot({ path: `${OUT}/reset-code.png` });
  await p.getByRole('button', { name: 'パスワードを変える' }).click();
  await p.getByTestId('login-message').waitFor();
  eq(await p.locator('#email').inputValue(), EMAIL, 'ログインの画面に、メールアドレスが入っている');
  await p.locator('#password').fill(NEW_OTP_PW);
  await p.getByRole('button', { name: 'ログイン', exact: true }).click();
  await p.locator('#otp').waitFor();   // 新しいパスワードで通り、二段階認証へ
  await p.context().close();
});

/* ── 「この iPhone に保存する」（mobile/src/keep.ts。VITE_KEEP_SAMPLE=1 のビルドだけ） ── */
const OWNER = 'owner@example.com', OWNER_PW = 'Passw0rd-101', KEY = 'laru-keep-sample-2026-12-22';
const HOME = '[data-testid="home-summary"], [data-testid="home"]';
const home = async (p) => { await p.locator(`[data-testid="ai-first"], ${HOME}`).first().waitFor({ timeout: 60000 }); if (await p.getByTestId('ai-first').count()) await p.getByTestId('ai-yes').click(); await p.locator(HOME).first().waitFor({ timeout: 60000 }); };
const account = async (p) => { await p.getByTestId('account-top').first().click(); await p.getByTestId('logout').waitFor(); await p.getByTestId('contracts').waitFor({ timeout: 60000 }); };
const logout = async (p) => { await account(p); await p.getByTestId('logout').click(); await p.getByTestId('login-message').waitFor({ timeout: 30000 }); };
const face = (p, v) => p.evaluate(([k, x]) => sessionStorage.setItem(`${k}-face`, x), [KEY, v]);
const kept = (p) => p.evaluate((k) => JSON.parse(sessionStorage.getItem(k) ?? 'null')?.account ?? null, KEY);
const signIn = async (p, email, password) => { await p.locator('#email').fill(email); await p.locator('#password').fill(password); await p.getByRole('button', { name: 'ログイン', exact: true }).click(); };

await check('保存：初めは切ってある。切ったままログインすると、何も残らない', async () => {
  const p = await open(); const sw = p.getByTestId('keep');
  eq([await sw.getAttribute('aria-checked'), await p.getByTestId('saved-login').isVisible()], ['false', false], '初めの形');
  await p.screenshot({ path: `${OUT}/keep-off.png` });
  await signIn(p, OWNER, OWNER_PW); await home(p); eq(await kept(p), null, '残っていない');
  await account(p); eq(await p.getByTestId('saved-row').count(), 0, 'アカウントの画面にも出ない'); await p.getByTestId('logout').click(); await p.getByTestId('login-message').waitFor();
  eq(await p.locator('#password').isVisible(), true, 'いつもの欄が出る');
  await p.context().close();
});

await check('保存：入れてログインすると、次からは「Face ID でログイン」だけで入れる。やめる・確かめられないときも、行き止まりにならない', async () => {
  const p = await open();
  await p.getByText('この iPhone に保存する', { exact: true }).click();
  await p.screenshot({ path: `${OUT}/keep-on.png` });
  await signIn(p, OWNER, 'Wrong-pass-000'); await p.locator('.login-form .note.error').waitFor(); eq(await kept(p), null, 'まちがえたパスワードは残さない');
  await signIn(p, OWNER, OWNER_PW); await home(p); eq(await kept(p), OWNER, '残した');
  await logout(p);
  eq([await p.getByTestId('saved-open').innerText(), await p.getByTestId('saved-as').innerText(), await p.locator('#password').isVisible()], ['Face ID でログイン', OWNER, false], '保存しているときの形');
  await p.screenshot({ path: `${OUT}/keep-saved.png` });
  await face(p, 'cancel'); await p.getByTestId('saved-open').click(); await p.waitForTimeout(200);
  eq([await p.getByTestId('saved-open').isEnabled(), await p.getByTestId('saved-error').isVisible()], [true, false], 'やめたときは、何も言わずに戻る');
  await face(p, 'fail'); await p.getByTestId('saved-open').click(); await p.getByTestId('saved-error').waitFor(); await p.screenshot({ path: `${OUT}/keep-failed.png` });
  await p.getByTestId('saved-other').click(); eq([await p.locator('#password').isVisible(), await p.getByTestId('keep').getAttribute('aria-checked')], [true, 'true'], 'パスワードの欄も出せる');
  await p.reload(); await p.getByTestId('saved-open').waitFor(); await face(p, 'ok'); await p.getByTestId('saved-open').click(); await home(p);
  await account(p); await p.waitForTimeout(600); await p.getByTestId('saved-row').scrollIntoViewIfNeeded(); await p.screenshot({ path: `${OUT}/keep-account.png` });
  await p.getByTestId('saved-drop').click(); await p.getByTestId('toast').waitFor(); eq([await kept(p), await p.getByTestId('saved-row').count()], [null, 0], 'アカウントの画面から消せる');
  await p.getByTestId('logout').click(); await p.getByTestId('login-message').waitFor(); eq(await p.locator('#password').isVisible(), true, '消したあとは、いつもの欄');
  await p.context().close();
});

await check('保存：同じ人が切ってログインすると消える。ほかの人が切ってログインしても、前の人の分は残る', async () => {
  const p = await open(); await p.getByTestId('keep').click(); await signIn(p, OWNER, OWNER_PW); await home(p); await logout(p);
  await p.getByTestId('saved-other').click(); await p.getByTestId('keep').click(); await signIn(p, EMAIL, NEW_OTP_PW); await p.locator('#otp').waitFor(); eq(await kept(p), OWNER, 'ほかの人：残る');
  await p.reload(); await p.getByTestId('saved-other').click(); await p.getByTestId('keep').click(); await signIn(p, ` ${OWNER.toUpperCase()} `.trim(), OWNER_PW); await home(p); eq(await kept(p), null, '同じ人：消える');
  await p.context().close();
});

await check('保存：ほかの所でパスワードを変えていたら、わけを書いて、いつもの欄を出す（メールアドレスは入れてある・切り替えは入れたまま）', async () => {
  const p = await open(); await p.getByTestId('keep').click(); await signIn(p, OWNER, OWNER_PW); await home(p); await logout(p);
  await p.evaluate(([k, e]) => sessionStorage.setItem(k, JSON.stringify({ account: e, secret: 'old-password-1' })), [KEY, OWNER]);
  await p.getByTestId('saved-open').click(); await p.locator('#password').waitFor(); await p.screenshot({ path: `${OUT}/keep-stale.png` });
  eq([await kept(p), await p.locator('#email').inputValue(), await p.getByTestId('keep').getAttribute('aria-checked')], [null, OWNER, 'true'], '消して、入れ直す形');
  if (!/保存していたパスワードでは/.test(await p.getByTestId('login-message').innerText())) throw new Error('わけが出ていない');
  await p.locator('#password').fill(OWNER_PW); await p.getByRole('button', { name: 'ログイン', exact: true }).click(); await home(p); eq(await kept(p), OWNER, '新しいもので残し直す');
  // 端末のパスコードを外した（iOS が控えを消す）
  await logout(p); await p.evaluate((k) => sessionStorage.removeItem(k), KEY); await p.getByTestId('saved-open').click(); await p.locator('#password').waitFor();
  if (!/もう残っていません/.test(await p.getByTestId('login-message').innerText())) throw new Error('消えたわけが出ていない');
  await p.context().close();
});

await check('保存：二段階認証の人は、Face ID のあとに確認コードへ。決め直すと、保存も新しいパスワードに替わる', async () => {
  const p = await open(); await p.getByTestId('keep').click(); await signIn(p, EMAIL, NEW_OTP_PW); await p.locator('#otp').waitFor(); eq(await kept(p), EMAIL, '残した');
  await p.reload(); await p.getByTestId('saved-open').click(); await p.locator('#otp').waitFor();
  await p.reload(); await p.getByTestId('reset-open').click(); eq(await p.locator('#reset-email').inputValue(), EMAIL, 'メールアドレスは入れてある');
  await p.getByRole('button', { name: '確認コードを送る' }).click(); await p.locator('#reset-code').waitFor();
  const sent = String((await (await fetch(`${LARUBOT}/__test/codes?email=${encodeURIComponent(EMAIL)}`)).json()).code ?? '');
  await p.locator('#reset-code').fill(sent); await p.locator('#reset-password').fill('Passw0rd-102-third-one'); await p.getByRole('button', { name: 'パスワードを変える' }).click();
  await p.getByTestId('login-message').waitFor(); await p.screenshot({ path: `${OUT}/keep-reset.png` });
  await p.getByTestId('saved-open').click(); await p.locator('#otp').waitFor();
  await p.context().close();
});

await check('保存：新規登録で入れると、メールの確認が済んでから残る。アカウントを削除すると、いっしょに消える', async () => {
  const p = await open(); const mail = `keep-${Date.now()}@example.com`, pass = 'Passw0rd-keep-1';
  await p.getByTestId('signup-open').click(); await p.locator('#su-company').fill('保存の試しの会社'); await p.locator('#su-email').fill(mail); await p.locator('#su-password').fill(pass);
  await p.getByTestId('keep').click(); await p.locator('#su-agree').check(); await p.screenshot({ path: `${OUT}/keep-signup.png`, fullPage: true });
  await p.getByRole('button', { name: '確認コードを送る' }).click(); await p.locator('#su-code').waitFor(); eq(await kept(p), null, '確かめる前は残さない');
  const code = String((await (await fetch(`${LARUBOT}/__test/codes?email=${encodeURIComponent(mail)}`)).json()).code ?? '');
  await p.locator('#su-code').fill(code); await p.getByRole('button', { name: '登録してはじめる' }).click(); await home(p); eq(await kept(p), mail, '登録できてから残す');
  await account(p); await p.getByTestId('delete-start').click(); await p.locator('#del-password').waitFor();
  if (!/自動では解約されません/.test(await p.getByTestId('delete-store').innerText())) throw new Error('ストアの定期購入の案内が無い');
  // この端末のストアで続いている定期購入があるとき：名前を出し、解約の画面へのボタンを置く
  await p.evaluate(() => { const id = 'jp.laruvisona.laru.hp.hp.monthly'; window.__laruStore = { subs: [{ productId: id, original: 'del-1', accountToken: '', start: Date.now(), expires: Date.now() + 20 * 864e5, willAutoRenew: true, renewsTo: id, finished: true }] }; });
  await p.locator('[data-testid="back"], button[aria-label="戻る"]').first().click(); await p.getByTestId('delete-start').click(); await p.locator('#del-password').waitFor();
  const going = await p.getByTestId('delete-store').innerText(); if (!/LARU HP「.+」/.test(going) || !/止まらず/.test(going)) throw new Error(`続いている定期購入の名前が無い（${going}）`);
  eq(await p.getByTestId('delete-manage').isEnabled(), true, 'サブスクリプションの管理'); await p.getByTestId('delete-store').scrollIntoViewIfNeeded(); await p.screenshot({ path: `${OUT}/delete-contracts.png` });
  await p.locator('#del-password').fill(pass); await p.locator('#delete-confirm').fill('削除します'); await p.getByTestId('delete-final').click();
  await p.getByTestId('login-message').waitFor({ timeout: 30000 }); eq([await kept(p), await p.locator('#password').isVisible()], [null, true], '削除で消える');
  if (!/サブスクリプションは、まだ続いています/.test(await p.getByTestId('login-message').innerText())) throw new Error('削除のあとに、残った定期購入の案内が無い');
  await p.context().close();
});

await check('保存：使えない端末（パスコードの無い iPhone・Android）では、切り替えを出さない', async () => {
  const c = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' }); const p = await c.newPage();
  await p.addInitScript((k) => sessionStorage.setItem(`${k}-face`, 'none'), KEY); await p.goto(APP); await p.locator('#password').waitFor(); await p.waitForTimeout(300);
  eq([await p.getByTestId('keep').count(), await p.getByTestId('saved-login').isVisible()], [0, false], '出ていない');
  await c.close();
});
await b.close();
console.log(`\n${ok} OK${ng.length ? `／NG ${ng.length}：${ng.join('・')}` : ''}`);
process.exit(ng.length ? 1 : 0);
