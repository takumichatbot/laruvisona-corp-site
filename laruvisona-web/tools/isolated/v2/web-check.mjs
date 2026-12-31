#!/usr/bin/env node
// 隔離環境 v2：Web（ブラウザの管理画面）のログイン（laru-hp-web）を、本物の HP サービス（Next・LARUHP_ACCOUNTS=larubot）と
// 偽物の larubot（ログインの画面・private_key_jwt・ID トークン）で、本物のブラウザ（Playwright の Chromium）を使って確かめる（2026-12-15）。
// アプリは、アプリの中で完結するログインのまま（ここでは見ない。api-check.mjs と tools/isolated/native）。
//   node web-check.mjs --state <v2 の置き場所> --api http://127.0.0.1:3330
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { mintToken, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
import { nextMemory, roomy } from './roomy.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const API = opt('api', 'http://127.0.0.1:3330');
const PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const LARUBOT = opt('larubot', 'http://127.0.0.1:9810');
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const { chromium } = createRequire(import.meta.url)('playwright');

let okCount = 0;
const failures = [];
async function check(name, fn) {
  await roomy(STATE);
  try { await fn(); okCount++; console.log(`OK｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${name}｜${e.message}`); try { await page.screenshot({ path: path.join(STATE, 'web-ng.png') }); console.log(`  いまの画面：${page.url()} → ${path.join(STATE, 'web-ng.png')}`); } catch { /* 画面を開く前 */ } }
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

// 見本：偽物の larubot の見本の人の会社（見本の会社・見本の会社B）にサイトを置く（seed-app.mjs と同じ形）
await fetch(`${LARUBOT}/__test/reset`, { method: 'POST' });
const seed = JSON.parse((await import('node:child_process')).execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST], { encoding: 'utf8' }));

const browser = await chromium.launch();
const context = await browser.newContext();
const page = await context.newPage();
const req = context.request;
const sessionCookie = async () => (await context.cookies(API)).find((c) => c.name === 'laru_s');
const sessionRow = async (cookie) => (await svc(`/laruhp_web_sessions?id=eq.${crypto.createHash('sha256').update(cookie).digest('hex')}&select=*`))[0] ?? null;

await check('ログインしていない：セッションは無い（signedIn:false）。API は 401', async () => {
  eq((await (await req.get(`${API}/api/laru/auth/session`)).json()).signedIn, false, 'signedIn');
  eq((await req.get(`${API}/api/sites`)).status(), 401, '/api/sites');
});

await check('ログイン：larubot のログインの画面へ行き、メールとパスワードで入ると、HP に戻ってセッションの cookie が付く', async () => {
  await page.goto(`${API}/api/laru/auth/login?next=/laruHP/auth/login?from=web-check`);
  assert(page.url().startsWith(`${LARUBOT}/oauth/authorize?`), `larubot の画面ではない：${page.url()}`);
  const u = new URL(page.url());
  eq(u.searchParams.get('client_id'), 'laru-hp-web', 'client_id');
  eq(u.searchParams.get('code_challenge_method'), 'S256', 'PKCE');
  assert(u.searchParams.get('nonce') && u.searchParams.get('state'), 'nonce・state が無い');
  await page.fill('#email', 'owner@example.com');
  await page.fill('#password', 'Passw0rd-101');
  await Promise.all([page.waitForURL(`${API}/laruHP/auth/login?from=web-check`, { timeout: 90000, waitUntil: 'commit' }), page.click('#submit')]);
  const c = await sessionCookie();
  assert(c, 'セッションの cookie が無い');
  assert(c.httpOnly && c.sameSite === 'Lax' && c.path === '/', `cookie の属性 ${JSON.stringify(c)}`);
  assert(!(await context.cookies(API)).some((x) => x.name === 'laru_tx' && x.value), 'ログインの途中の cookie が残っている');
});

let firstCookie;
await check('セッション：DB には cookie の SHA-256 と、暗号にしたトークンだけ（cookie そのもの・平文のトークンは無い）', async () => {
  const c = await sessionCookie();
  firstCookie = c.value;
  const row = await sessionRow(c.value);
  assert(row, 'セッションの行が無い');
  eq(row.sub, subFor(101), '人');
  eq(row.cid, 'cmp_test', '会社');
  assert(row.id !== c.value && /^v1\./.test(row.refresh_enc) && /^v1\./.test(row.access_enc) && /^v1\./.test(row.id_token_enc), '暗号になっていない');
  assert(!JSON.stringify(row).includes('eyJ'), '平文の JWT が入っている');
});

await check('ログイン中：メール・会社・権限がわかり、API は cookie だけで動く（今の会社のサイトだけ）', async () => {
  const s = await (await req.get(`${API}/api/laru/auth/session`)).json();
  eq(s.signedIn, true, 'signedIn'); eq(s.email, 'owner@example.com', 'email'); eq(s.cid, 'cmp_test', 'cid'); eq(s.perm, 'admin', 'perm');
  const sites = await (await req.get(`${API}/api/sites`)).json();
  const ids = sites.sites.map((x) => x.id);
  assert(ids.includes(seed.siteA) && !ids.includes(seed.siteB), `一覧が違う ${JSON.stringify(ids)}`);
});

await check('切り替え：ほかのサイトの画面からは受けない（Origin）。入っていない会社は 403。見本の会社B に替えると、その会社のサイトだけ', async () => {
  eq((await req.post(`${API}/api/laru/auth/switch`, { data: { cid: 'cmp_b' }, headers: { origin: 'https://evil.example' } })).status(), 403, 'ほかのサイトから');
  const nm = await req.post(`${API}/api/laru/auth/switch`, { data: { cid: 'cmp_nope' }, headers: { origin: API } });
  eq(nm.status(), 403, '入っていない会社'); eq((await nm.json()).code, 'not_member', '理由');
  const r = await req.post(`${API}/api/laru/auth/switch`, { data: { cid: 'cmp_b' }, headers: { origin: API } });
  eq(r.status(), 200, '切り替え');
  const body = await r.json();
  eq(body.cid, 'cmp_b', 'cid'); eq(body.perm, 'member', 'perm');
  const ids = (await (await req.get(`${API}/api/sites`)).json()).sites.map((x) => x.id);
  assert(ids.includes(seed.siteB) && !ids.includes(seed.siteA), `一覧が違う ${JSON.stringify(ids)}`);
});

await check('更新：アクセストークンが切れると、更新トークンで取り直し（入れ替え）、そのまま使える', async () => {
  const before = await sessionRow(firstCookie);
  await svc(`/laruhp_web_sessions?id=eq.${before.id}`, { method: 'PATCH', body: JSON.stringify({ access_exp: new Date(Date.now() - 1000).toISOString() }) });
  eq((await req.get(`${API}/api/sites`)).status(), 200, '更新のあとの API');
  const after = await sessionRow(firstCookie);
  assert(after.refresh_enc !== before.refresh_enc, '更新トークンが入れ替わっていない');
  assert(Date.parse(after.access_exp) > Date.now() + 5 * 60_000, '新しいアクセストークンの期限が無い');
});

await check('同時の更新：切れた状態で 6 本同時に来ても全部通り、ログアウトにならない（larubot に頼むのは 1 本）', async () => {
  const row = await sessionRow(firstCookie);
  await svc(`/laruhp_web_sessions?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ access_exp: new Date(Date.now() - 1000).toISOString() }) });
  const all = await Promise.all(Array.from({ length: 6 }, () => req.get(`${API}/api/sites`)));
  eq(all.map((r) => r.status()).join(','), '200,200,200,200,200,200', '状態');
  // もう一度更新しても通る（使い終わった更新トークンが使われて、系列ごと取り消されていない）
  const again = await sessionRow(firstCookie);
  await svc(`/laruhp_web_sessions?id=eq.${again.id}`, { method: 'PATCH', body: JSON.stringify({ access_exp: new Date(Date.now() - 1000).toISOString() }) });
  eq((await req.get(`${API}/api/sites`)).status(), 200, 'そのあとの更新');
});

await check('アプリのトークン（Bearer）は、これまでどおり cookie なしで通る', async () => {
  const t = mintToken(STATE, { lbUid: 101, email: 'owner@example.com', cid: 'cmp_test', perm: 'admin', port: Number(new URL(LARUBOT).port) });
  const r = await fetch(`${API}/api/sites`, { headers: { Authorization: `Bearer ${t}` } });
  eq(r.status, 200, '状態');
});

await check('管理画面（LARU アカウントの形）：ダッシュボード・設定・予約・CRM・会員・料金・代理店・新規登録・パスワードの画面が、表を直接読まずに開ける。予約の枠・CRM の項目・Google のお店の ID は API で保存でき、ほかの会社のサイトには届かない', async () => {
  eq((await req.post(`${API}/api/laru/auth/switch`, { data: { cid: 'cmp_test' }, headers: { origin: API } })).status(), 200, '見本の会社（admin）にもどす');
  const errors = [];
  const onError = (e) => errors.push(`${page.url()}：${e.message}`);
  const onConsole = (m) => { if (m.type() === 'error' && /画面から表|account_config|Supabase/.test(m.text())) errors.push(`${page.url()}：${m.text().slice(0, 200)}`); };
  page.on('pageerror', onError);
  page.on('console', onConsole);
  const hasOption = (name) => page.waitForFunction((n) => [...document.querySelectorAll('option')].some((o) => o.textContent === n), name, { timeout: 180000 });
  const only = (process.env.LARU_WEB_PAGES || '').split(',').map((x) => x.trim()).filter(Boolean);
  const open = async (p, ready) => {
    if (only.length && !only.includes(p.replace('/laruHP/', ''))) return;
    // 画面を開くたびに記憶が増えるので、多すぎれば立て直す（開いている画面は、先に閉じておく）
    if (nextMemory() > 3200) { await page.goto('about:blank'); await roomy(STATE); }
    await page.goto(`${API}${p}`, { waitUntil: 'domcontentloaded', timeout: 300000 });
    await ready();
    const at = new URL(page.url()).pathname;
    assert(p.startsWith('/laruHP/auth') || !at.startsWith('/laruHP/auth'), `ログインの画面へ戻された：${p} → ${page.url()}`);
  };
  try {
    await open('/laruHP/dashboard', () => page.getByText('Aの工務店').first().waitFor({ timeout: 180000 }));
    await open('/laruHP/settings', () => page.getByTestId('laru-account-settings').waitFor({ timeout: 180000 }));
    // 代理店：見本の会社はエージェンシーのプランではないので、プランの案内（2026-12-17 までは LARU アカウントの形では「準備中」）。中身は agency-web-check.mjs
    await open('/laruHP/agency', () => page.getByText('エージェンシー（代理店向け）のプランで使えます').waitFor({ timeout: 180000 }));
    await open('/laruHP/booking', () => hasOption('Aの工務店'));
    // 予約の受付の設定：Stripe の登録の画面から戻ったとき（?connect=returned）は、入金先の状態を控えなしで読み直し、印を URL から消す
    if (!only.length || only.includes('booking/schedule')) {
      const fresh = page.waitForRequest((r) => /\/schedule\/payments\?fresh=1$/.test(r.url()), { timeout: 300000 });
      await page.goto(`${API}/laruHP/booking/schedule?connect=returned`, { waitUntil: 'domcontentloaded', timeout: 300000 });
      await fresh;
      await page.waitForFunction(() => !new URL(location.href).searchParams.has('connect'), null, { timeout: 60000 });
      assert(!new URL(page.url()).pathname.startsWith('/laruHP/auth'), `ログインの画面へ戻された：${page.url()}`);
    }
    // ショップ：画面から商品を足して直す（セッションを読まない画面でも、書き換えに会社の印が付く。2026-12-17 まで 409 になっていた）
    if (!only.length || only.includes('shop')) {
      await page.goto(`${API}/laruHP/shop`, { waitUntil: 'domcontentloaded', timeout: 300000 });
      await page.getByRole('button', { name: '商品・サービスを足す' }).click({ timeout: 300000 });
      await page.getByPlaceholder('例：カットカラーセット').fill('見本の商品（Web の確かめ）');
      await page.getByPlaceholder('5000').fill('1200');
      const [added] = await Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/products') && r.request().method() === 'POST', { timeout: 120000 }), page.getByRole('button', { name: '商品を足す', exact: true }).click()]);
      eq(added.status(), 200, `ショップの商品の追加 ${await added.text()}`);
      await page.getByRole('button', { name: '直す', exact: true }).first().click();
      await page.getByPlaceholder('5000').fill('1500');
      const [edited] = await Promise.all([page.waitForResponse((r) => r.url().includes('/api/products?productId=') && r.request().method() === 'PATCH', { timeout: 120000 }), page.getByRole('button', { name: '保存する', exact: true }).click()]);
      eq(edited.status(), 200, `ショップの商品の編集 ${await edited.text()}`);
      eq(added.request().headers()['x-laru-cid'], 'cmp_test', '書き換えの会社の印');
    }
    await open('/laruHP/crm', () => hasOption('Aの工務店'));
    // サイトを選ぶ欄は、サイトが 2 つ以上のときだけ出る。1 つなら、その会員の数が出ていればよい
    await open('/laruHP/members', () => page.getByText('会員数').first().waitFor({ timeout: 180000 }));
    await open('/laruHP/plans', () => page.waitForLoadState('networkidle', { timeout: 180000 }));
    await open('/laruHP/auth/signup', () => page.getByTestId('laru-login').waitFor({ timeout: 180000 }));
    await open('/laruHP/auth/update-password', () => page.getByTestId('laru-password').waitFor({ timeout: 180000 }));
  } finally {
    page.off('pageerror', onError);
    page.off('console', onConsole);
  }
  eq(errors.join('\n'), '', '画面の例外');

  // 画面が使う API（書き換えは、画面を開いたときの会社を X-LARU-CID で付ける）
  const h = { origin: API, 'x-laru-cid': 'cmp_test' };
  const prof = await (await req.get(`${API}/api/account/profile`)).json();
  eq(JSON.stringify([prof.plan, prof.subscription_status, prof.agency, prof.company?.cid]), JSON.stringify(['hp-bot-seo', 'active', null, 'cmp_test']), '契約と設定（会社の契約）');
  eq((await req.patch(`${API}/api/account/profile`, { data: { gmb_place_id: 'ChIJ_test-1' }, headers: h })).status(), 200, 'Google のお店の ID');
  eq((await (await req.get(`${API}/api/account/profile`)).json()).gmb_place_id, 'ChIJ_test-1', '保存した ID');
  eq((await req.patch(`${API}/api/account/profile`, { data: { gmb_place_id: 'x y' }, headers: h })).status(), 400, '形の違う ID');
  const cfg = { slots: [{ id: 's1', datetime: '2027-01-05T01:00:00.000Z', duration: 60, label: '相談', available: true }] };
  eq((await req.patch(`${API}/api/sites/${seed.siteA}`, { data: { booking_config: cfg }, headers: { origin: API } })).status(), 409, '会社の印が無い書き換え');
  const bk = await req.patch(`${API}/api/sites/${seed.siteA}`, { data: { booking_config: cfg }, headers: h });
  eq(bk.status(), 200, `予約の枠 ${await bk.text()}`);
  const withData = (await (await req.get(`${API}/api/sites?include=data`)).json()).sites.find((x) => x.id === seed.siteA);
  eq(withData?.data?.bookingConfig?.slots?.[0]?.id, 's1', '予約の枠の読み直し');
  eq((await req.patch(`${API}/api/sites/${seed.siteB}`, { data: { booking_config: cfg }, headers: h })).status(), 404, 'ほかの会社のサイトの予約の枠');
  const [ct] = await svc('/contacts', { method: 'POST', body: JSON.stringify({ site_id: seed.siteA, type: 'booking', name: '見本', email: 'guest@example.com', extra_fields: { slot_id: 's1' } }) });
  eq((await req.patch(`${API}/api/contacts`, { data: { id: ct.id, extra_patch: { crm_note: 'メモ' } }, headers: h })).status(), 400, 'extra_fields は、画面から書けない');
  const bookings = (await (await req.get(`${API}/api/contacts?siteId=${seed.siteA}&type=booking`)).json()).contacts;
  assert(bookings.length >= 1 && bookings.every((b) => b.type === 'booking'), `予約だけ ${JSON.stringify(bookings.map((b) => b.type))}`);
  eq((await req.get(`${API}/api/hp/members/manage?siteId=${seed.siteA}`)).status(), 200, '会員の一覧');
  eq((await req.get(`${API}/api/hp/members/manage?siteId=${seed.siteB}`)).status(), 403, 'ほかの会社のサイトの会員');
});

await check('対応状態・メモ・連絡する日：問い合わせの画面と CRM の画面で同じ。前の CRM の画面の値も残す。自動のメール用の行は、一覧に出さない', async () => {
  const h = { origin: API, 'x-laru-cid': 'cmp_test' }, mk = async (o) => (await svc('/contacts', { method: 'POST', body: JSON.stringify({ site_id: seed.siteA, email: 'guest@example.com', ...o }) }))[0];
  const old = await mk({ name: '前の 値さん', crm_note: '電話した', extra_fields: { crm_status: '成約', crm_note: '見積もり済み', followup_at: '2027-01-10', color: '青' } });
  const mail = await mk({ name: '予約表の 予約さん', type: 'booking', read: true, crm_status: 'done', extra_fields: { appointment_id: crypto.randomUUID() } });
  const fresh = await mk({ name: '新しい 方さん', message: '料金を教えてください。' });
  const list = async () => (await (await req.get(`${API}/api/contacts?siteId=${seed.siteA}`)).json()).contacts, one = async (id) => (await list()).find((c) => c.id === id);
  const seen = await one(old.id);
  eq(JSON.stringify([seen.crm_status, seen.crm_note, seen.crm_followup_at, seen.extra_fields]), JSON.stringify(['done', '電話した\n---\n見積もり済み', '2027-01-10T00:00:00.000Z', { color: '青' }]), '前の値を重ねて読む');
  assert(!(await list()).some((c) => c.id === mail.id), '自動のメール用の行が、一覧に出ている');
  eq((await req.patch(`${API}/api/contacts`, { data: { id: old.id, crm_status: 'new' }, headers: h })).status(), 200, '状態を戻す');
  const row = (await svc(`/contacts?id=eq.${old.id}&select=crm_status,crm_note,extra_fields`))[0];
  eq(JSON.stringify([row.crm_status, row.crm_note, row.extra_fields]), JSON.stringify(['new', '電話した\n---\n見積もり済み', { color: '青' }]), '保存したときに、1 か所にまとまる');
  // CRM の画面で動かして、問い合わせの画面で見る
  await page.goto(`${API}/laruHP/crm`, { waitUntil: 'domcontentloaded', timeout: 300000 });
  await page.getByRole('button', { name: '一覧', exact: true }).click({ timeout: 300000 });
  await page.getByText('新しい 方さん').first().click();
  await page.getByPlaceholder('対応の内容・次にすること（お客さまには見えません）').fill('折り返す');
  await page.locator('input[type="date"]').fill('2027-01-12');
  const save = (name) => Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/contacts') && r.request().method() === 'PATCH', { timeout: 120000 }), page.getByRole('button', { name, exact: true }).last().click()]);
  eq((await save('保存する'))[0].status(), 200, 'メモと日付'); eq((await save('対応中'))[0].status(), 200, '状態');
  const mine = (await svc(`/contacts?id=eq.${fresh.id}&select=crm_status,crm_note,crm_followup_at,extra_fields`))[0];
  eq(JSON.stringify([mine.crm_status, mine.crm_note, Date.parse(mine.crm_followup_at), mine.extra_fields]), JSON.stringify(['in_progress', '折り返す', Date.parse('2027-01-12T09:00:00+09:00'), {}]), 'CRM の画面の保存先');
  await page.goto(`${API}/laruHP/contacts?id=${fresh.id}`, { waitUntil: 'domcontentloaded', timeout: 300000 });
  await page.waitForFunction(() => [...document.querySelectorAll('input[type="date"]')].some((x) => x.value === '2027-01-12') && document.body.innerText.includes('折り返す'), null, { timeout: 60000 });
  await svc(`/contacts?id=in.(${[old.id, mail.id, fresh.id].join(',')})`, { method: 'DELETE' });
});

await check('ログアウト：larubot で取り消し、セッションと cookie を消し、larubot のログアウト（id_token_hint つき）へ', async () => {
  eq((await req.post(`${API}/api/laru/auth/logout`, { headers: { origin: 'https://evil.example', accept: 'application/json' } })).status(), 403, 'ほかのサイトから');
  const r = await req.post(`${API}/api/laru/auth/logout`, { headers: { origin: API, accept: 'application/json' } });
  eq(r.status(), 200, '状態');
  const b = await r.json();
  eq(b.server, 'revoked', 'larubot での取り消し');
  const u = new URL(b.logout_url);
  eq(`${u.origin}${u.pathname}`, `${LARUBOT}/oauth/logout`, 'ログアウトの先');
  eq(u.searchParams.get('post_logout_redirect_uri'), `${API}/laruHP/auth/login`, '戻り先');
  assert(u.searchParams.get('id_token_hint'), 'id_token_hint が無い');
  assert(!(await sessionCookie())?.value, 'cookie が残っている');
  eq(await sessionRow(firstCookie), null, 'セッションの行が残っている');
  eq((await (await req.get(`${API}/api/laru/auth/session`)).json()).signedIn, false, 'signedIn');
  // 前の cookie を手で送っても、もう通らない
  const replay = await fetch(`${API}/api/sites`, { headers: { cookie: `laru_s=${firstCookie}` } });
  eq(replay.status, 401, '前の cookie');
});

await check('戻りの誤り：ログインの途中の印（state）が合わなければ、セッションを作らずにログインの画面へ', async () => {
  const r = await req.get(`${API}/api/laru/auth/callback?code=x&state=forged`, { maxRedirects: 0 });
  eq(r.status(), 303, '状態');
  assert((r.headers().location || '').includes('laru_error=state'), `戻し先 ${r.headers().location}`);
  assert(!(await sessionCookie())?.value, 'cookie が付いた');
});

await check('戻りの発行元：state が合っていても、iss が無い・違えば受けない（RFC 9207）', async () => {
  for (const iss of [null, 'https://evil.example']) {
    const start = await req.get(`${API}/api/laru/auth/login?next=/laruHP/dashboard`, { maxRedirects: 0 });
    eq(start.status(), 302, 'ログインの始まり');
    const state = new URL(start.headers().location).searchParams.get('state');
    const q = new URLSearchParams({ code: 'x', state });
    if (iss) q.set('iss', iss);
    const r = await req.get(`${API}/api/laru/auth/callback?${q}`, { maxRedirects: 0 });
    eq(r.status(), 303, `状態（iss=${iss}）`);
    assert((r.headers().location || '').includes('laru_error=issuer'), `戻し先 ${r.headers().location}`);
    assert(!(await sessionCookie())?.value, 'cookie が付いた');
  }
});

await browser.close();
console.log(`== Web のログイン（laru-hp-web）：${okCount} 通過／${failures.length} 失敗`);
process.exit(failures.length ? 1 : 0);
