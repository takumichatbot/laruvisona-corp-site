#!/usr/bin/env node
// 隔離環境 v2：エージェンシーの「クライアントの会社」（larubot の「Web の返事 10」の 2 章）を、本物の HP サービスと偽物の larubot で、
// 本物のブラウザ（管理者・担当者・サイトを見る人）とアプリの画面の API から確かめる（2026-12-27）。
//   node clients-check.mjs --state <v2 の置き場所> --api http://127.0.0.1:3330
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintToken, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE);
const API = opt('api', 'http://127.0.0.1:3330');
const PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const LARUBOT = opt('larubot', 'http://127.0.0.1:9810');
const SHOTS = opt('shots', path.join(STATE, 'clients'));
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const { chromium } = createRequire(import.meta.url)('playwright');
fs.mkdirSync(SHOTS, { recursive: true });

let okCount = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); okCount++; console.log(`OK｜${name}`); }
  catch (e) { failures.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 600)}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const eq = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function svc(pathname, init = {}) {
  const res = await fetch(`${PGRST}${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`PostgREST ${pathname} ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const post = async (p, body) => { const r = await fetch(`${LARUBOT}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }); assert(r.ok, `${p} ${r.status}`); return r.json(); };
const app = async (token, method, p, body) => {
  // アプリは、書き換える要求に、画面の会社を付ける（札の会社と同じ）
  const own = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).cid;
  const r = await fetch(`${API}${p}`, { method, headers: { authorization: `Bearer ${token}`, 'x-laruhp-client': 'app; screens=6', ...(body ? { 'content-type': 'application/json', 'x-laru-cid': own } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return [r.status, await r.json().catch(() => null)];
};
const inPage = (page, method, url, body, headers = {}) => page.evaluate(async ([m, u, b, h]) => {
  const r = await fetch(u, { method: m, headers: { ...(b ? { 'Content-Type': 'application/json' } : {}), ...h }, body: b ? JSON.stringify(b) : undefined });
  return [r.status, await r.json().catch(() => null)];
}, [method, url, body ?? null, headers]);

await post('/__test/reset');
// 見本の会社の、ほかの確かめが使うサイトは消さない：終わるまで、別の会社の名前にして、よけておく（途中で止まった前の回の分は、先に戻す）
const AWAY = ['cmp_test', 'cmp_b'];
const move = (from, to) => svc(`/sites?company_public_id=eq.${from}`, { method: 'PATCH', body: JSON.stringify({ company_public_id: to }) });
for (const c of AWAY) { await move(`${c}_away`, c); await move(c, `${c}_away`); }
await svc('/sites?company_public_id=like.cl_*', { method: 'DELETE' });
await svc('/laruhp_company_plans?features->>client_of=eq.cmp_test', { method: 'DELETE' });
const seed = JSON.parse((await import('node:child_process')).execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST], { encoding: 'utf8' }));
await svc('/laruhp_company_plans?cid=eq.cmp_test', { method: 'PATCH', body: JSON.stringify({ plan: 'agency', subscription_status: 'active' }) });
await svc(`/sites?id=eq.${seed.siteA}`, { method: 'PATCH', body: JSON.stringify({ data: { clientName: '見本設備', clientEmail: 'mihon@example.com', clientNote: '値引きの約束' } }) });
await post('/__test/hp/agency', { cid: 'cmp_test' });
const siteRow = async (id = seed.siteA) => (await svc(`/sites?id=eq.${id}&select=id,name,slug,published,company_public_id,user_id,data`))[0];
const slugA = (await siteRow()).slug;

const browser = await chromium.launch();
const login = async (page, next, email, password, until) => {
  await page.goto(`${API}/api/laru/auth/login?next=${encodeURIComponent(next)}`);
  await page.fill('#email', email);
  await page.fill('#password', password);
  await Promise.all([page.waitForURL(until, { timeout: 180000, waitUntil: 'commit' }), page.click('#submit')]);
};
const chatIdOf = async () => { const r = await fetch(`${API}/hp/${slugA}`); const h = await r.text(); return [r.status, /data-public-id=\\?"([^"\\]+)/.exec(h)?.[1] ?? null]; };
let cid = '';

try {
  const own = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await own.newPage();

  await check('会社を分ける：代理店の画面で、サイトから 1 回押すと、larubot に会社ができて、サイトがその会社へ移る', async () => {
    await login(page, '/laruHP/agency', 'owner@example.com', 'Passw0rd-101', /\/laruHP\/agency/);
    await page.getByTestId('agency-site').first().waitFor({ timeout: 240000 });
    await page.screenshot({ path: path.join(SHOTS, '1-before.png'), fullPage: true });
    await page.getByTestId('agency-split').first().click();
    const dialog = page.getByTestId('agency-dialog');
    eq(await dialog.getByLabel('会社の名前').inputValue(), '見本設備', '名前は、クライアントの名前から');
    await page.screenshot({ path: path.join(SHOTS, '2-split.png') });
    await dialog.getByRole('button', { name: '会社を作って移す' }).click();
    await page.getByTestId('agency-made').waitFor({ timeout: 120000 });
    const card = page.getByTestId('agency-company').filter({ hasText: '見本設備' });
    await card.getByTestId('agency-site').first().waitFor({ timeout: 60000 });
    const row = await siteRow();
    cid = row.company_public_id;
    assert(/^cl_/.test(cid), `サイトの会社：${cid}`);
    const plan = (await svc(`/laruhp_company_plans?cid=eq.${cid}&select=plan,subscription_status,features`))[0];
    eq([plan.plan, plan.features.client_of, plan.features.client_name, plan.features.client_ref], [null, 'cmp_test', '見本設備', `site:${seed.siteA}`], 'HP の控え');
    await page.screenshot({ path: path.join(SHOTS, '3-after.png'), fullPage: true });
  });

  await check('同じサイトをもう一度分けようとすると 409。larubot の側にも、会社は 1 つだけ', async () => {
    const r = await inPage(page, 'POST', '/api/agency/companies', { name: '見本設備', siteId: seed.siteA });
    eq([r[0], r[1].code], [409, 'already_client'], '2 回目');
    const mine = (await inPage(page, 'GET', '/api/agency'))[1];
    eq(mine.clients.length, 1, 'クライアントの会社の数');
    eq(mine.sites.map((s) => s.company), [cid], 'サイトの会社');
  });

  await check('この会社を開く：このタブだけがその会社になる。サイトの保存もできる。ほかのタブは代理店の会社のまま', async () => {
    await Promise.all([page.waitForURL(/laru_co=/, { timeout: 120000 }), page.getByTestId('agency-open').first().click()]);
    await page.getByTestId('client-strip').getByText('見本設備').waitFor({ timeout: 120000 });
    eq(await page.getByRole('link', { name: /クライアント管理|エージェンシー管理/ }).count(), 0, '道しるべに代理店の画面');
    const s = (await inPage(page, 'GET', '/api/laru/auth/session'))[1];
    eq([s.cid, s.perm, s.client], [cid, 'admin', { name: '見本設備', agency: 'cmp_test', acting: true }], 'セッション');
    eq((await inPage(page, 'GET', '/api/sites'))[1].sites.map((x) => x.id), [seed.siteA], 'サイトの一覧');
    const put = await inPage(page, 'PUT', `/api/sites/${seed.siteA}`, { name: '見本設備のサイト' });
    eq(put[0], 200, `保存 ${JSON.stringify(put[1]).slice(0, 120)}`);
    eq((await siteRow()).name, '見本設備のサイト', 'DB の名前');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(SHOTS, '4-client-dashboard.png'), fullPage: true });
    const other = await own.newPage();
    await other.goto(`${API}/laruHP/dashboard`);
    const o = (await inPage(other, 'GET', '/api/laru/auth/session'))[1];
    eq([o.cid, o.client ?? null], ['cmp_test', null], 'ほかのタブ');
    await other.close();
    // 画面を移っても（同じタブ）続く
    await page.goto(`${API}/laruHP/settings`);
    await page.getByTestId('client-strip').getByText('見本設備').waitFor({ timeout: 120000 });
  });

  await check('公開ページのチャットの窓は、そのクライアントの会社の ID になる', async () => {
    const pub = await inPage(page, 'POST', `/api/sites/${seed.siteA}/publish`, {});
    eq(pub[0], 200, `公開 ${JSON.stringify(pub[1]).slice(0, 160)}`);
    eq(await chatIdOf(), [200, cid], 'data-public-id');
  });

  await check('ほかの会社は開けない：知らない会社・見本の会社B を付けると 403。代理店の画面へ戻ると、代理店の会社', async () => {
    for (const bad of ['cmp_b', 'cl_nothing']) { const r = await inPage(page, 'GET', '/api/sites', null, { 'X-LARU-CLIENT': bad }); eq([r[0], r[1].code], [403, 'client_not_found'], bad); }
    await Promise.all([page.waitForURL(/\/laruHP\/agency/, { timeout: 120000 }), page.getByTestId('client-back').click()]);
    await page.getByTestId('agency-company').first().waitFor({ timeout: 120000 });
    eq((await inPage(page, 'GET', '/api/laru/auth/session'))[1].cid, 'cmp_test', '戻ったあとの会社');
  });

  const staff = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const sp = await staff.newPage();
  await check('担当者（その会社だけに招待された人）：その会社のサイトだけが見える。代理店のメモ・代理店の画面は見えない。サイトは増やせない', async () => {
    await post('/__test/member', { cid, lbUid: 501, perm: 'admin', email: 'staff@example.com', password: 'Passw0rd-501', person: '見本 花子' });
    await login(sp, '/laruHP/dashboard', 'staff@example.com', 'Passw0rd-501', /\/laruHP\/dashboard/);
    await sp.getByText('見本設備のサイト').first().waitFor({ timeout: 240000 });
    const s = (await inPage(sp, 'GET', '/api/laru/auth/session'))[1];
    eq([s.cid, s.client], [cid, { name: '見本設備', agency: 'cmp_test', acting: false }], 'セッション');
    eq(await sp.getByTestId('client-strip').count(), 0, '担当者には「戻る」の帯を出さない');
    eq((await inPage(sp, 'GET', '/api/sites?include=data'))[1].sites.map((x) => [x.id, x.data?.clientNote ?? null, x.data?.clientName ?? null]), [[seed.siteA, null, null]], 'サイトの一覧とメモ');
    eq(((await inPage(sp, 'GET', `/api/sites/${seed.siteA}`))[1].site.data ?? {}).clientNote ?? null, null, 'サイト 1 つのメモ');
    eq((await inPage(sp, 'GET', '/api/agency'))[1], { allowed: false }, '代理店の画面');
    const add = await inPage(sp, 'POST', '/api/sites', { name: '勝手に作る', industry: 'other', blocks_json: { v: 2, pages: [] } });
    eq([add[0], add[1].code], [403, 'client_staff'], 'サイトを増やす');
    eq((await inPage(sp, 'GET', '/api/sites', null, { 'X-LARU-CLIENT': 'cmp_test' }))[0], 403, '代理店の会社は開けない');
    eq(await sp.getByRole('button', { name: /^(作成|新しいサイト|新しいサイトを作成|サイトを複製)$/ }).count(), 0, '増やすボタン');
    // はじめての案内：説明が、いつも画面の中にある（スマホの幅で、最後まで進める）
    const tour = sp.getByTestId('onboarding-tour');
    await tour.waitFor({ timeout: 30000 });
    for (let i = 0; i < 6 && await tour.count(); i++) {
      await sp.waitForTimeout(500);
      const b = await tour.boundingBox();
      assert(b && b.y >= 0 && b.y + b.height <= 844 && b.x >= 0 && b.x + b.width <= 390, `案内が画面の外：${JSON.stringify(b)}`);
      if (i === 0) await sp.screenshot({ path: path.join(SHOTS, '5-staff-tour.png') });
      await tour.getByRole('button', { name: /次へ|完了/ }).click();
    }
    eq(await tour.count(), 0, '案内が終わる');
    eq(await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, '横にはみ出さない');
    await sp.evaluate(() => window.scrollTo(0, 0));
    await sp.screenshot({ path: path.join(SHOTS, '5-staff.png'), fullPage: true });
  });

  await check('アプリの画面：代理店の会社では「クライアント管理」、切り替えたあとはその会社のホーム（契約は代理店のもの）', async () => {
    const mint = (o) => mintToken(STATE, { email: 'owner@example.com', perm: 'admin', lbUid: 101, ...o });
    const [st, sc] = await app(mint({ cid: 'cmp_test' }), 'GET', '/api/app/screens/hp.agency');
    eq(st, 200, JSON.stringify(sc).slice(0, 200));
    const list = sc.blocks.find((b) => b.id === 'companies');
    eq(list.items.map((r) => [r.title, r.open]), [['見本設備', { screen: 'hp.agency.company', params: { cid } }]], '会社の一覧');
    const [s2, one] = await app(mint({ cid: 'cmp_test' }), 'GET', `/api/app/screens/hp.agency.company?cid=${cid}`);
    eq([s2, one.blocks.find((b) => b.type === 'buttons').items[0]], [200, { label: 'この会社を開く', style: 'primary', open: { company: cid } }], '会社 1 つ');
    const [s3, home] = await app(mint({ cid }), 'GET', '/api/app/screens/hp.home');
    eq([s3, home.blocks.find((b) => b.id === 'plan')?.items[0].title], [200, 'ご契約：エージェンシー（代理店）'], 'クライアントの会社のホーム');
    assert(!JSON.stringify(home.blocks).includes('hp.agency'), 'クライアントの会社に、代理店の画面が出ている');
    const [s4, status] = await app(mint({ cid }), 'GET', '/api/account/status');
    eq([s4, status.plan, status.client_company], [200, 'agency', true], '契約の状態');
    const [s5, made] = await app(mint({ cid: 'cmp_test' }), 'POST', '/api/app/do/agency.company.add', { values: { name: '山田商店' }, requestId: '0b9f1e7a-3a35-4a55-9d1a-000000000001' });
    eq([s5, /山田商店/.test(made?.message ?? '')], [200, true], JSON.stringify(made).slice(0, 200));
    const again = await app(mint({ cid: 'cmp_test' }), 'POST', '/api/app/do/agency.company.add', { values: { name: '山田商店' }, requestId: '0b9f1e7a-3a35-4a55-9d1a-000000000001' });
    eq([again[0], again[1].open], [200, made.open], '押し直しても、同じ会社');
  });

  await check('問い合わせ：クライアントのサイトに届いた 1 件が、代理店の画面の「まだ見ていない問い合わせ」に出て、その会社として開く', async () => {
    const sub = await fetch(`${API}/api/contact`, { method: 'POST', headers: { 'content-type': 'application/json', origin: API }, body: JSON.stringify({ siteId: seed.siteA, name: '見本 太郎', email: 'taro@example.com', message: '見積もりをお願いします' }) });
    assert(sub.ok, `問い合わせを送れない ${sub.status} ${(await sub.text()).slice(0, 160)}`);
    await page.goto(`${API}/laruHP/agency`);
    const item = page.getByTestId('agency-inbox').getByRole('link').first();
    await item.waitFor({ timeout: 120000 });
    assert(/見本 太郎/.test(await item.innerText()) && /見本設備/.test(await item.innerText()), await item.innerText());
    await page.screenshot({ path: path.join(SHOTS, '6-inbox.png'), fullPage: true });
    await Promise.all([page.waitForURL(/\/laruHP\/contacts\?.*laru_co=/, { timeout: 120000 }), item.click()]);
    await page.getByText('見積もりをお願いします').first().waitFor({ timeout: 120000 });
    await page.screenshot({ path: path.join(SHOTS, '7-contact.png'), fullPage: true });
    await page.goto(`${API}/laruHP/agency?laru_co=`);
    await page.getByTestId('agency-company').first().waitFor({ timeout: 120000 });
  });

  await check('やめる：公開ページのチャットが消える（サイトは公開のまま）。また使うと戻る', async () => {
    const card = page.getByTestId('agency-company').filter({ hasText: '見本設備' }).first();
    await card.getByRole('button', { name: 'やめる' }).click();
    await page.screenshot({ path: path.join(SHOTS, '8-stop.png') });
    await page.getByTestId('agency-dialog').getByRole('button', { name: 'やめる' }).click();
    await page.getByText(/^やめている会社/).waitFor({ timeout: 60000 });
    eq(await chatIdOf(), [200, null], 'やめたあとの公開ページ');
    const back = await inPage(page, 'PATCH', `/api/agency/companies/${cid}`, { state: 'active' });
    eq([back[0], back[1].client?.state], [200, 'active'], 'また使う');
    eq(await chatIdOf(), [200, cid], '戻したあとの公開ページ');
    const mv = await inPage(page, 'PUT', `/api/agency/sites/${seed.siteA}`, { company: 'cmp_b' });
    eq(mv[0], 404, '代理店の外の会社へは移せない');
  });

  await check('larubot の口が止まっているとき：一覧は控えで出て、サイトの編集はできる。作る・直すは、わけを出して断る', async () => {
    await post('/__test/hp/clients-down', { down: true });
    const a = (await inPage(page, 'GET', '/api/agency'))[1];
    eq([a.clientsLive, a.clients.map((c) => c.name).sort(), a.clients[0].ai_replies], [false, ['山田商店', '見本設備'].sort(), null], '控えで出す');
    const r = await inPage(page, 'PATCH', `/api/agency/companies/${cid}`, { name: '名前を替える' });
    eq([r[0], r[1].code], [503, 'larubot_unavailable'], '直す');
    await post('/__test/hp/clients-down', { down: false });
    eq((await inPage(page, 'PATCH', `/api/agency/companies/${cid}`, { name: '見本設備 株式会社' }))[1].client.name, '見本設備 株式会社', '戻ったあと');
  });

  await check('エージェンシーでなくなったら：クライアントの会社では、公開もチャットも使えない。代理店の会社へ戻すと、元のサイトに戻る', async () => {
    eq((await inPage(page, 'PUT', `/api/agency/sites/${seed.siteA}`, { company: null }))[0], 200, '代理店の会社へ戻す');
    eq((await siteRow()).company_public_id, 'cmp_test', 'サイトの会社');
    eq((await chatIdOf())[1], 'cmp_test', 'チャットの窓も戻る');
    eq((await inPage(page, 'PUT', `/api/agency/sites/${seed.siteA}`, { company: cid }))[0], 200, 'もう一度移す');
    await svc('/laruhp_company_plans?cid=eq.cmp_test', { method: 'PATCH', body: JSON.stringify({ plan: 'hp' }) });
    eq((await chatIdOf())[1], null, 'ほかのプランでは、クライアントの会社のチャットは出ない');
    const st = await app(mintToken(STATE, { email: 'owner@example.com', perm: 'admin', lbUid: 101, cid }), 'GET', '/api/account/status');
    eq(st[1].plan === 'agency', false, '契約の状態');
    await svc('/laruhp_company_plans?cid=eq.cmp_test', { method: 'PATCH', body: JSON.stringify({ plan: 'agency' }) });
  });
} finally {
  await browser.close();
  await svc('/sites?company_public_id=like.cl_*', { method: 'DELETE' }).catch(() => {});
  await svc(`/sites?company_public_id=in.(${AWAY.join(',')})`, { method: 'DELETE' }).catch(() => {});
  for (const c of AWAY) await move(`${c}_away`, c).catch(() => {});
  await svc('/laruhp_company_plans?features->>client_of=eq.cmp_test', { method: 'DELETE' }).catch(() => {});
  await svc('/laruhp_company_plans?cid=eq.cmp_test', { method: 'PATCH', body: JSON.stringify({ plan: 'hp-bot-seo' }) }).catch(() => {});
}
console.log(`\n${okCount} 件 OK${failures.length ? `／${failures.length} 件 NG：\n  ${failures.join('\n  ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
void subFor;
