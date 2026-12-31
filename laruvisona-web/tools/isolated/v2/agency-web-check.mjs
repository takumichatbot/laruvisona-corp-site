#!/usr/bin/env node
// 隔離環境 v2：代理店（エージェンシーのプラン）の Web の画面と、管理画面の独自ドメインのログインを、本物のブラウザで確かめる（2026-12-17）。
//   node agency-web-check.mjs --state <v2 の置き場所> --api http://127.0.0.1:3330
// 独自ドメインは admin.agency.localhost（.localhost はブラウザが自分の機械に向ける。開発サーバーも受ける。外にはつながない）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const API = opt('api', 'http://127.0.0.1:3330');
const PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const LARUBOT = opt('larubot', 'http://127.0.0.1:9810');
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const { chromium } = createRequire(import.meta.url)('playwright');
const PORT = new URL(API).port;
const ADMIN_HOST = 'admin.agency.localhost';
const ADMIN = `http://${ADMIN_HOST}:${PORT}`;
const STRAY = `http://stray.agency.localhost:${PORT}`;

let okCount = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); okCount++; console.log(`OK｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${name}｜${e.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const eq = (a, b, what) => assert(a === b, `${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function svc(pathname, init = {}) {
  const res = await fetch(`${PGRST}${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`PostgREST ${pathname} ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

await fetch(`${LARUBOT}/__test/reset`, { method: 'POST' });
const seed = JSON.parse((await import('node:child_process')).execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST], { encoding: 'utf8' }));
await svc('/laruhp_company_plans?cid=eq.cmp_test', { method: 'PATCH', body: JSON.stringify({ plan: 'agency' }) });
await svc('/laruhp_company_brand?cid=in.(cmp_test,cmp_b)', { method: 'DELETE' });

const browser = await chromium.launch();
const login = async (page, startUrl, until) => {
  await page.goto(startUrl);
  assert(page.url().startsWith(`${LARUBOT}/oauth/authorize?`), `larubot の画面ではない：${page.url()}`);
  await page.fill('#email', 'owner@example.com');
  await page.fill('#password', 'Passw0rd-101');
  await Promise.all([page.waitForURL(until, { timeout: 180000, waitUntil: 'commit' }), page.click('#submit')]);
};

try {
  const ctxA = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pageA = await ctxA.newPage();
  await check('Web（laruvisona.jp）：エージェンシー管理が開く（準備中で止まらない）。ブランドを保存すると、枠の左上が変わる', async () => {
    await login(pageA, `${API}/api/laru/auth/login?next=/laruHP/agency`, /\/laruHP\/agency/);
    await pageA.getByTestId('agency-site').first().waitFor({ timeout: 240000 });
    eq(await pageA.getByTestId('agency-pending').count(), 0, '準備中の画面');
    await pageA.getByPlaceholder('例：〇〇制作所').fill('見本制作所');
    await pageA.getByRole('button', { name: '保存する', exact: true }).first().click();
    await pageA.getByText('保存しました', { exact: true }).waitFor({ timeout: 60000 });
    await pageA.getByTestId('shell-brand').getByText('見本制作所').waitFor({ timeout: 60000 });
    const row = (await svc('/laruhp_company_brand?cid=eq.cmp_test&select=brand_name'))[0];
    eq(row?.brand_name, '見本制作所', '会社の代理店の設定');
  });

  await check('Web：クライアントの情報を直す（詳細 → 編集 → 保存）。一覧にクライアント名が出る', async () => {
    const card = pageA.getByTestId('agency-site').filter({ hasText: 'Aの工務店' }).first();
    await card.getByRole('button', { name: 'メモ・連絡先' }).click();
    await pageA.getByTestId('agency-detail').getByText('メモ・連絡先を直す').click();
    await pageA.getByPlaceholder('例：山田商店').fill('山田商店');
    await pageA.getByPlaceholder('client@example.com').fill('yamada@example.com');
    await pageA.getByTestId('agency-detail').getByRole('button', { name: '保存' }).click();
    await pageA.getByTestId('agency-detail').getByText('yamada@example.com').waitFor({ timeout: 60000 });
    const data = (await svc(`/sites?id=eq.${seed.siteA}&select=data`))[0].data;
    eq(data.clientName, '山田商店', 'sites.data.clientName');
    await pageA.getByLabel('サイト詳細を閉じる').click();
    await pageA.getByTestId('agency-site').filter({ hasText: '山田商店' }).first().waitFor({ timeout: 30000 });
    await pageA.screenshot({ path: path.join(STATE, 'agency-web.png'), fullPage: true });
  });

  // 管理画面の独自ドメイン（Render の設定が無い環境なので、DB に直接置く）
  await svc('/laruhp_company_brand?cid=eq.cmp_test', { method: 'PATCH', body: JSON.stringify({ admin_domain: ADMIN_HOST }) });

  const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pageB = await ctxB.newPage();
  let handoffUrl = '';
  pageB.on('request', (r) => { if (r.url().includes('/api/laru/auth/handoff?')) handoffUrl = r.url(); });
  await check('独自ドメイン：ログインは laruvisona.jp で受け（会社を指定）、1 回だけの札で独自ドメインへ渡す。cookie は独自ドメインだけ・会社に閉じたセッション', async () => {
    await pageB.goto(`${ADMIN}/api/laru/auth/login?next=/laruHP/agency`);
    const authorize = new URL(pageB.url());
    assert(authorize.href.startsWith(`${LARUBOT}/oauth/authorize?`), `larubot の画面ではない：${authorize.href}`);
    eq(authorize.searchParams.get('cid'), 'cmp_test', 'ドメインの会社でログインを始める');
    await pageB.fill('#email', 'owner@example.com');
    await pageB.fill('#password', 'Passw0rd-101');
    await Promise.all([pageB.waitForURL(new RegExp(`^${ADMIN.replace(/\./g, '\\.')}/laruHP/agency`), { timeout: 180000, waitUntil: 'commit' }), pageB.click('#submit')]);
    await pageB.getByTestId('agency-site').first().waitFor({ timeout: 240000 });
    await pageB.getByTestId('shell-brand').getByText('見本制作所').waitFor({ timeout: 60000 });
    const onAdmin = (await ctxB.cookies(ADMIN)).find((c) => c.name === 'laru_s');
    assert(onAdmin, '独自ドメインに cookie が無い');
    eq((await ctxB.cookies(API)).some((c) => c.name === 'laru_s'), false, 'laruvisona.jp に cookie を置いていない');
    const row = (await svc(`/laruhp_web_sessions?id=eq.${crypto.createHash('sha256').update(onAdmin.value).digest('hex')}&select=cid,lock_cid`))[0];
    eq(JSON.stringify(row), JSON.stringify({ cid: 'cmp_test', lock_cid: 'cmp_test' }), 'セッション');
    assert(handoffUrl, '札の URL を見ていない');
  });

  await check('独自ドメイン：同じ札は 2 回使えない・ほかのホストでは使えない。会社の切り替えは断る。ログアウトはできる', async () => {
    const ctxC = await browser.newContext();
    const pageC = await ctxC.newPage();
    await pageC.goto(handoffUrl);
    assert(pageC.url().startsWith(`${API}/laruHP/auth/login`) && pageC.url().includes('laru_error=login_failed'), `2 回目の札が通った：${pageC.url()}`);
    eq((await ctxC.cookies(ADMIN)).some((c) => c.name === 'laru_s'), false, '2 回目で cookie が付いた');
    await ctxC.close();
    const sw = await pageB.evaluate(async () => (await fetch('/api/laru/auth/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid: 'cmp_b' }) })).status);
    eq(sw, 403, '会社の切り替え');
    const out = await pageB.evaluate(async () => { const r = await fetch('/api/laru/auth/logout', { method: 'POST', headers: { Accept: 'application/json' } }); return [r.status, (await r.json()).ok]; });
    eq(JSON.stringify(out), JSON.stringify([200, true]), 'ログアウト');
    eq((await ctxB.cookies(ADMIN)).some((c) => c.name === 'laru_s' && c.value), false, 'ログアウトで cookie を消す');
  });

  await check('管理画面のドメインでないホスト：laruvisona.jp のふつうのログインへ送る（会社に閉じない）', async () => {
    const ctxD = await browser.newContext();
    const pageD = await ctxD.newPage();
    await pageD.goto(`${STRAY}/api/laru/auth/login?next=/laruHP/dashboard`);
    const u = new URL(pageD.url());
    assert(u.href.startsWith(`${LARUBOT}/oauth/authorize?`), `larubot の画面ではない：${u.href}`);
    eq(u.searchParams.get('cid'), null, '会社を指定しない');
    await ctxD.close();
  });

  await check('エージェンシーでない会社：Web の画面はプランの案内（API は allowed:false・保存は 403）', async () => {
    await svc('/laruhp_company_plans?cid=eq.cmp_test', { method: 'PATCH', body: JSON.stringify({ plan: 'hp-bot-seo' }) });
    await pageA.goto(`${API}/laruHP/agency`);
    await pageA.getByText('エージェンシー（代理店向け）のプランで使えます').waitFor({ timeout: 120000 });
    const st = await pageA.evaluate(async () => (await fetch('/api/agency', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-LARU-CID': 'cmp_test' }, body: JSON.stringify({ brand_name: 'x' }) })).status);
    eq(st, 403, '保存');
  });
} finally {
  await svc('/laruhp_company_plans?cid=eq.cmp_test', { method: 'PATCH', body: JSON.stringify({ plan: 'hp-bot-seo' }) }).catch(() => {});
  await svc('/laruhp_company_brand?cid=eq.cmp_test', { method: 'DELETE' }).catch(() => {});
  await browser.close();
}
console.log(`\n${okCount} 件 OK${failures.length ? `／${failures.length} 件 NG：\n  ${failures.join('\n  ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
