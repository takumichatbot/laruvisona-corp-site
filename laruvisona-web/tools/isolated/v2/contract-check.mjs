#!/usr/bin/env node
/*
  Web で申し込んだ契約（カード）の、いつまで・領収書・解約・解約をやめる（2026-12-31）：Web のホームと、アプリの「ご契約」の画面。
    LARUHP_V2_FAKE_RESEND=1 で HP を起動 → アプリの debug-local のビルドを 4180 に置く
    node tools/isolated/v2/contract-check.mjs --state <v2 の置き場所> [--shots <写真の置き場所>]
  隔離環境 v2 だけで動く。本物の Stripe・larubot・Resend には出ない
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mintToken, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';

const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = 'http://127.0.0.1:3330', PGRST = 'http://127.0.0.1:55443', LARUBOT = 'http://127.0.0.1:9810', STRIPE = 'http://127.0.0.1:9830', RESEND = 'http://127.0.0.1:9850', APP = 'http://127.0.0.1:4180/', SHOTS = opt('shots', '/tmp/laru-web-check/contract');
fs.mkdirSync(SHOTS, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), HOOK = fs.readFileSync(path.join(STATE, 'stripe-webhook-secret'), 'utf8').trim(), CO = 'cmp_test';
const { chromium } = createRequire(import.meta.url)('playwright');
let good = 0, p = null; const ng = [], errors = [];
const check = async (name, fn) => { try { const r = await fn(); good++; console.log(`OK｜${name}${r ? `｜${r}` : ''}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).replace(/\x1b\[[0-9;]*m/g, '').slice(0, 500)}`); await p?.screenshot({ path: path.join(SHOTS, `ng-${ng.length}.png`), fullPage: true }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };
const json = (u, body, method) => fetch(u, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then((r) => r.json());
const svc = async (q, init = {}) => { const r = await fetch(`${PGRST}${q}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }), t = await r.text(); if (!r.ok) throw new Error(`PostgREST ${q} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const api = async (q, { method = 'GET', body, perm = 'admin' } = {}) => {
  const r = await fetch(`${API}${q}`, { method, headers: { Authorization: `Bearer ${mintToken(STATE, { lbUid: 101, email: 'owner@example.com', cid: CO, perm, port: 9810 })}`, 'X-LARUHP-Client': 'app; screens=8', ...(method === 'GET' ? {} : { 'x-laru-cid': CO, 'Content-Type': 'application/json' }) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const hook = async (type, object, previous_attributes) => {
  const payload = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, object: 'event', type, created: Math.floor(Date.now() / 1000), livemode: false, data: { object, ...(previous_attributes ? { previous_attributes } : {}) } }), t = Math.floor(Date.now() / 1000);
  return (await fetch(`${API}/api/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${crypto.createHmac('sha256', HOOK).update(`${t}.${payload}`).digest('hex')}` }, body: payload })).status;
};
const sec = (days) => Math.floor(Date.now() / 1000) + days * 86_400, ja = (s) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(s * 1000));
const SUB = `sub_contract_${Date.now().toString(36)}`, CUS = `cus_contract_${Date.now().toString(36)}`, mails = async () => (await json(`${RESEND}/__test`)).mails;
const stripeSub = (o) => json(`${STRIPE}/__test/subscription/${SUB}`, o), inStripe = async () => (await json(`${STRIPE}/__test/state`)).subs[SUB];

// 用意：会社「見本の会社」に、カードの契約（はじめて 1 か月）
await json(`${LARUBOT}/__test/reset`, {}); await json(`${LARUBOT}/__test/app-data`, { reply: true, chatOps: true, sampleCompany: false }); await json(`${LARUBOT}/__test/app-screens`, { enabled: true, examples: 'reply32' });
await svc(`/sites?company_public_id=eq.${CO}`, { method: 'DELETE' }); execFileSync('node', [path.join(import.meta.dirname, 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST]);
await stripeSub({ customer: CUS, metadata: { cid: CO, plan: 'hp-bot', buyer: subFor(101) } }); await stripeSub({ start_date: sec(-31) }); const END = (await inStripe()).items.data[0].current_period_end;
await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'PATCH', body: JSON.stringify({ plan: 'hp-bot', subscription_status: 'active', billing_source: 'stripe', stripe_customer_id: CUS, stripe_subscription_id: SUB, contract_starts_at: new Date(sec(-31) * 1000).toISOString(), contract_ends_at: new Date(END * 1000).toISOString() }) });

const b = await chromium.launch({ args: ['--disable-web-security', '--lang=ja-JP'] }), web = await b.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
await web.addInitScript(() => { try { localStorage.setItem('laruhp_tour_done', new Date().toISOString()); } catch { /* 使えない所 */ } });
p = await web.newPage(); p.setDefaultTimeout(30000); p.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); const settle = async (ms = 500) => { await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(ms); };
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await Promise.all([p.waitForURL((u) => u.pathname.startsWith('/laruHP/'), { timeout: 120000 }), p.click('#submit')]); await settle();
eq(await p.evaluate(async (c) => (await fetch('/api/laru/auth/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid: c }) })).status, CO), 200, '会社を開く');
const card = p.getByTestId('home-plan'), box = p.getByTestId('contract-box'), home = async () => { await p.goto(`${API}/laruHP/dashboard`); await card.waitFor(); await settle(700); };

await check('Web：はじめの 6 か月。次の更新日と、解約できる日が出る。領収書は、まだ無いので出さない', async () => {
  await home(); const t = await box.innerText(); is(t.includes(`次の更新日：${ja(END)}`) && /最低のご契約期間は \d{4}年\d{1,2}月\d{1,2}日までで/.test(t) && !/領収書/.test(t), t); await card.screenshot({ path: path.join(SHOTS, '01-term.png') });
  const r = await api('/api/account/contract', { method: 'POST', body: { action: 'end' } }); eq([r.status, r.json.code, /までです。そのあとから/.test(r.json.error)], [409, 'min_term', true], '断る'); eq((await inStripe()).cancel_at_period_end ?? false, false, 'Stripe は、そのまま');
});
await check('口：member・見るだけの人は 403。何をするかが無ければ 400。契約の無い会社は null', async () => {
  for (const perm of ['member', 'readonly']) eq([(await api('/api/account/contract', { perm })).status, (await api('/api/account/contract', { method: 'POST', body: { action: 'end' }, perm })).status], [403, 403], perm);
  eq((await api('/api/account/contract', { method: 'POST', body: { action: 'x' } })).status, 400, '知らない動き');
});
await stripeSub({ start_date: sec(-220) }); await json(`${STRIPE}/__test/invoice`, { customer: CUS, amount: 6028, at: sec(-61) }); await json(`${STRIPE}/__test/invoice`, { customer: CUS, amount: 5478, at: sec(-31) }); await json(`${STRIPE}/__test/invoice`, { customer: CUS, amount: 0, at: sec(-220) });
await check('Web：領収書の一覧（新しい順・0 円は出さない）。押すと、請求書と領収書の PDF の画面', async () => {
  await home(); await box.getByText('領収書・請求書（2）').click(); eq((await box.locator('.hm-bills li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')), [`${ja(sec(-31))} 5,478円`, `${ja(sec(-61))} 6,028円`], '並び');
  is(/^https:\/\/invoice\.stripe\.test\/in_/.test(await box.locator('.hm-bills a').first().getAttribute('href')), '行き先'); await card.screenshot({ path: path.join(SHOTS, '02-receipts.png') });
});

// アプリ
const phone = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ja-JP', isMobile: true, hasTouch: true, reducedMotion: 'reduce', bypassCSP: true }), w = p; p = await phone.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const ready = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(350); }, line = (t) => p.locator('main button', { hasText: t }).first(), shot = (n) => p.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: true });
await p.goto(APP, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email'); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]'); await p.locator('[data-testid="ai-no"]').click(); await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 }); await ready();
await check('アプリ：HP のタブの「プラン」から、ご契約の画面へ。次の更新日・領収書・解約するボタン', async () => {
  await p.click('nav.tabbar button[data-tab="hp"]'); await ready(); is(/次の更新日・領収書・解約/.test(await line('プラン：').innerText()), await line('プラン：').innerText()); await line('プラン：').click(); await p.locator('h1', { hasText: 'ご契約' }).waitFor(); await ready();
  const t = await p.locator('main').innerText(); is(t.includes('HP + Bot') && t.includes('カード（月払い）') && t.includes(ja(END)) && t.includes('5,478円') && t.includes('解約する'), t.slice(0, 400)); await shot('03-app');
});
await check('アプリ：解約する → 確かめる → いつまで使えるか。Stripe は、期間の終わりで解約', async () => {
  await fetch(`${RESEND}/__test`, { method: 'DELETE' }); await line('解約する').click(); await p.getByText('解約しますか？').waitFor(); await p.screenshot({ path: path.join(SHOTS, '04-ask.png') }); await p.getByTestId('confirm-cancel').click(); eq((await inStripe()).cancel_at_period_end ?? false, false, '戻る＝何もしない');
  await line('解約する').click(); await p.getByTestId('confirm-ok').click(); await p.getByText('解約の手続きが済んでいます').waitFor(); await ready(); const t = await p.locator('main').innerText(); is(t.includes(`${ja(END)}まで、これまでどおり使えます`) && !t.includes('解約する') && !t.includes('次の更新日'), t.slice(0, 300)); await shot('05-ended');
  const s = await inStripe(); eq([s.cancel_at_period_end, s.cancel_at], [true, END], 'Stripe');
});
await check('メール：解約の手続きが済んだことを、申し込んだ人へ 1 通。権利は、まだそのまま', async () => {
  eq(await hook('customer.subscription.updated', await inStripe(), { cancel_at: null, cancel_at_period_end: false }), 200, '知らせ'); const m = (await mails()).filter((x) => /解約/.test(x.subject)); eq(m.map((x) => [x.to[0], x.subject]), [['owner@example.com', '【LARU HP】解約のお手続きを受け付けました']], '1 通');
  is(m[0].text.includes(`${ja(END)}まで、これまでどおり使えます`), m[0].text); fs.writeFileSync(path.join(SHOTS, 'mail.html'), m[0].html); eq((await svc(`/laruhp_company_plans?cid=eq.${CO}&select=plan,subscription_status`))[0], { plan: 'hp-bot', subscription_status: 'active' }, '控え');
  eq(await hook('customer.subscription.updated', await inStripe(), { metadata: {} }), 200, 'ほかの知らせ'); eq((await mails()).filter((x) => /解約/.test(x.subject)).length, 1, 'ほかの変わり目では送らない');
});
await check('Web のホーム：「次の更新日」ではなく、いつまで使えるか。「解約をやめて、続けて使う」で元に戻る', async () => {
  p = w; await home(); const t = await box.innerText(); is(t.includes('解約の手続きが済んでいます。') && t.includes(`${ja(END)}まで、これまでどおり使えます`) && !t.includes('次の更新日'), t); await card.screenshot({ path: path.join(SHOTS, '06-web-ended.png') });
  await box.getByRole('button', { name: '解約をやめて、続けて使う' }).click(); await box.getByText('解約をやめました。').waitFor(); is((await box.innerText()).includes(`次の更新日：${ja(END)}`), '元の形'); const s = await inStripe(); eq([s.cancel_at_period_end, s.cancel_at], [false, null], 'Stripe');
  await hook('customer.subscription.updated', s, { cancel_at: END, cancel_at_period_end: true }); eq((await mails()).filter((x) => /解約/.test(x.subject)).map((x) => x.subject), ['【LARU HP】解約のお手続きを受け付けました', '【LARU HP】解約を取りやめました'], 'メール');
});
await check('カードが通らないとき：アプリは「お支払いの確認ができていません」→ ご契約。新しく申し込む案内は出さない。Web は、カードを替えるボタン', async () => {
  await stripeSub({ status: 'past_due' }); await hook('customer.subscription.updated', await inStripe(), { status: 'active' }); const s = (await api('/api/app/screens/hp.home')).json, t = JSON.stringify(s.blocks); is(/お支払いの確認ができていません/.test(t) && /hp\.contract/.test(t) && !/公開は、有料プランで使えます/.test(t), t.slice(0, 500));
  is(/会社の管理者にお知らせください/.test(JSON.stringify((await api('/api/app/screens/hp.home', { perm: 'member' })).json.blocks)), 'member'); is(/お支払いの確認ができていません/.test(JSON.stringify((await api('/api/app/screens/hp.contract')).json.blocks)), 'ご契約の画面');
  await home(); is(await card.getByRole('button', { name: 'お支払いのカードを替える' }).count() === 1, 'Web のボタン'); const c = await card.innerText(); is(/HP \+ Bot Standard/.test(c) && /カードを替えると、元のとおり使えます/.test(c) && !/まだ契約していません|プランを比べる|次の更新日/.test(c), c); await card.screenshot({ path: path.join(SHOTS, '07-due.png') });
});
await check('契約が終わったあと・アプリで買った契約：ここには出さない', async () => {
  await stripeSub({ status: 'canceled' }); eq((await api('/api/account/contract')).json, { contract: null }, '終わった契約'); await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'PATCH', body: JSON.stringify({ plan: 'hp-bot', subscription_status: 'active', billing_source: 'app_store' }) });
  eq((await api('/api/account/contract')).json, { contract: null }, 'アプリの契約'); eq((await api('/api/account/contract', { method: 'POST', body: { action: 'end' } })).status, 409, '解約はストアから'); is(/変更・解約・購入の復元/.test(JSON.stringify((await api('/api/app/screens/hp.home')).json.blocks)), 'プランの行');
  await home(); eq(await box.count(), 0, 'Web のホーム'); is(/アプリ（App Store・Google Play）でお申し込みのご契約です/.test(await card.innerText()), '案内');
});
await check('画面の誤りが無い・横にはみ出さない', async () => { eq(errors, [], '誤り'); is(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'はみ出し'); });

await svc(`/laruhp_company_plans?cid=eq.${CO}`, { method: 'PATCH', body: JSON.stringify({ plan: 'hp-bot-seo', subscription_status: 'active', billing_source: 'stripe', stripe_customer_id: null, stripe_subscription_id: null }) });
await b.close(); console.log(`\n${good} OK／${ng.length} NG${ng.length ? `\n  ${ng.join('\n  ')}` : ''}`); process.exit(ng.length ? 1 : 0);
