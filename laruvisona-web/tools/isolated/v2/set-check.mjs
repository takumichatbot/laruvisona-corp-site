#!/usr/bin/env node
/*
  法人向けのセット（2026-12-30）：案内（/sets）→ ログイン → 申し込みの確認（/laruHP/set）→ お支払い（偽物の Stripe）→ 契約の写し → larubot への知らせ → メール → 使っているあとの画面 → 大きさの変更 まで
    node tools/isolated/v2/set-check.mjs --state <v2 の置き場所> [--shots <写真の置き場所>]
  隔離環境 v2（LARUHP_SETS_PREVIEW=1 で開く）だけで動く。本物の Stripe・larubot・メールには出ない
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { mintSecurityEvent } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const LARUBOT = opt('larubot', 'http://127.0.0.1:9810'), STRIPE = opt('stripe', 'http://127.0.0.1:9830'), MAIL = opt('mail', 'http://127.0.0.1:9850'), SHOTS = opt('shots', '');
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), HOOK = fs.readFileSync(path.join(STATE, 'stripe-webhook-secret'), 'utf8').trim();
const { chromium } = createRequire(import.meta.url)('playwright');
let good = 0; const ng = [];
const check = async (name, fn) => { try { await fn(); good++; console.log(`OK｜${name}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `ng-${ng.length}.png`), fullPage: true }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };
const json = (u, body) => fetch(u, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then((r) => r.json());
const svc = async (pathname, init = {}) => {
  const r = await fetch(`${PGRST}${pathname}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
  const t = await r.text(); if (!r.ok) throw new Error(`PostgREST ${pathname} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
};
const again = () => svc('/hp_public_rate_limits?scope=eq.plan-billing', { method: 'DELETE' });   // 1 分に 1 回の決まりを、確かめのために空ける
const RUN = Date.now().toString(36), A = `cmp_seta_${RUN}`, B = `cmp_setb_${RUN}`, NAME = '見本設備 株式会社';
/** この確かめで作った会社の契約の控えを消す（偽物の Stripe を立て直すと、控えの契約が見つからず、ほかの確かめの「読み直し」が失敗するため） */
const clean = async () => { await svc('/laruhp_company_plans?cid=like.cmp_set*', { method: 'DELETE' }); await svc('/laruhp_company_admin_notes?cid=like.cmp_set*', { method: 'DELETE' }); };
await clean(); await json(`${LARUBOT}/__test/reset`, {});
await json(`${LARUBOT}/__test/member`, { cid: A, name: NAME, lbUid: 101, perm: 'admin' });
await json(`${LARUBOT}/__test/member`, { cid: B, name: '別々に契約中の会社', lbUid: 101, perm: 'admin' });
await fetch(`${MAIL}/__test`, { method: 'DELETE' });

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const p = await ctx.newPage(); p.setDefaultTimeout(20000);
const errors = []; p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
await ctx.route('https://checkout.stripe.test/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>stripe</h1>' }));
const shot = async (n, o = {}) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: true, ...o }); };
const settle = async () => { await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(250); };
const paper = () => p.locator('.so-paper').innerText();
const choose = (name) => p.locator('.so-sets label', { hasText: name }).click();
const pay = p.getByTestId('so-pay');

await check('案内：セットごとに「申し込む」と「先に相談する」。申し込むは、そのセットを選んだ形で開く', async () => {
  await p.goto(`${API}/sets`); await settle();
  eq(await p.locator('.st-card-go').count(), 3, '申し込むボタン'); eq(await p.locator('.st-card-ask').count(), 3, '相談'); await shot('01-sets', { fullPage: false });
  await p.locator('.st-card', { hasText: 'プロ' }).last().locator('.st-card-go').click(); await p.waitForURL(/\/laruHP\/set\?plan=set-pro/); await settle();
  is(/法人向けセット（プロ）/.test(await paper()) && /93,500/.test(await paper()), await paper());
});
await check('ログインの前：中身と額が見える。続きは LARU アカウントで。戻ると、選んだとおりに開く', async () => {
  await p.getByTestId('so-login').waitFor(); await choose('スタンダード'); await p.locator('.so-pays label', { hasText: '年払い' }).click();
  is(/440,000円/.test((await paper()).replace(/\s/g, '')) && /税別 400,000円/.test(await paper()), await paper()); await shot('02-annual');
  await p.locator('.so-pays label', { hasText: '月払い' }).click();
  is(/きょうのお支払い\s*0円/.test((await paper()).replace(/\n/g, ' ').replace(/ +/g, ' ').replace('0 円', '0円')), await paper()); is(/2 か月目から/.test(await paper()) && /44,000/.test(await paper()), await paper()); await shot('03-out');
  await p.getByTestId('so-login').click(); await p.waitForURL(new RegExp(`^${LARUBOT}/oauth/authorize`));
  await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101');
  await Promise.all([p.waitForURL(/\/laruHP\/set\?plan=set-standard&billing=monthly/, { timeout: 180000, waitUntil: 'commit' }), p.click('#submit')]); await settle();
  eq(await p.locator('.so-sets label[data-on] .so-set-name').innerText(), 'スタンダード', '選んだセット');
});
const open = async (cid, q = 'plan=set-standard&billing=monthly') => {
  const r = await p.evaluate(async (c) => (await fetch('/api/laru/auth/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid: c }) })).status, cid); eq(r, 200, '会社を開く');
  await p.goto(`${API}/laruHP/set?${q}`); await p.locator('.so-who').waitFor(); await p.waitForFunction(() => !/確認しています/.test(document.querySelector('.so-steps')?.textContent ?? '')); await settle();
};
let session = null;
await check('申し込み：会社の名前が出る。同意が無いと進まない。お支払いの画面へ、セットの額・消費税・初月無料で渡す', async () => {
  await open(A); is((await p.locator('.so-who').innerText()).includes(NAME), await p.locator('.so-who').innerText()); eq(await p.locator('.so-field input').inputValue(), NAME, '宛名のはじめの値');
  await p.locator('.so-field input').fill(`${NAME} 総務部`); await pay.click(); await p.getByText('利用規約への同意が要ります').waitFor(); await shot('04-agree');
  await p.locator('#so-agree').check(); await again(); await pay.click(); await p.waitForURL(/checkout\.stripe\.test/);
  const st = await json(`${STRIPE}/__test/state`); session = Object.values(st.sessions).find((x) => x.metadata.cid === A);
  const price = st.prices[session.price];
  eq([price.unit_amount, price.currency, price.recurring.interval, price.tax_behavior, price.product, st.products[price.product].name], [40000, 'jpy', 'month', 'exclusive', 'laru_set_standard', 'LARU 法人向けセット（スタンダード）'], 'Stripe の値段');
  eq([session.coupon, session.subscription_metadata.plan, session.subscription_metadata.billing, session.subscription_tax_rates.length], ['coupon_first', 'set-standard', 'monthly', 1], '申し込みの中身');
  is(session.success_url.endsWith('/laruHP/set?done=1') && session.cancel_url.endsWith('/laruHP/set?plan=set-standard&billing=monthly&canceled=1'), session.success_url);
  is(/はじめの月は無料で、2 か月目から月 44,000円（税込）です。最低 6 か月/.test(session.submit_text), session.submit_text); eq(st.customers[session.customer].name, `${NAME} 総務部`, '領収書の宛名');
});
await check('お支払いの画面から戻る：まだ済んでいないと分かる。選び方はそのまま', async () => {
  await p.goto(`${API}/laruHP/set?plan=set-standard&billing=monthly&canceled=1`); await p.getByText('まだ、お申し込みは済んでいません').waitFor();
});
const hook = async (type, object) => {
  const payload = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, object: 'event', type, created: Math.floor(Date.now() / 1000), livemode: false, data: { object } }), t = Math.floor(Date.now() / 1000);
  const r = await fetch(`${API}/api/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${crypto.createHmac('sha256', HOOK).update(`${t}.${payload}`).digest('hex')}` }, body: payload });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const row = async (cid) => (await svc(`/laruhp_company_plans?cid=eq.${cid}&select=plan,subscription_status,billing_source,features`))[0];
const ent = async (cid) => (await json(`${LARUBOT}/__test/hp/state`)).entitlements?.[cid];
let sub = null;
await check('支払いが済んだあと：契約の控え・larubot への知らせ（セットの名前）・メール 2 通', async () => {
  const done = await json(`${STRIPE}/__test/complete`, { session: session.id }); sub = done.subscription;
  const r = await hook('checkout.session.completed', done.session); eq([r.status, r.json?.company], [200, 'active'], JSON.stringify(r.json));
  const x = await row(A); eq([x.plan, x.subscription_status, x.billing_source, x.features.set], ['hp-bot-seo', 'active', 'stripe', 'set-standard'], '控え');
  eq([(await ent(A))?.plan, (await ent(A))?.state], ['set-standard', 'active'], 'larubot への知らせ');
  await hook('checkout.session.completed', done.session);   // 同じ知らせがもう一度届いても、メールは増えない（Resend の Idempotency-Key）
  const box = (await json(`${MAIL}/__test`)).mails, mine = box.filter((m) => /セット/.test(m.subject));
  const to = (m) => [m.to].flat().join(',');
  is(mine.some((m) => to(m).includes('owner@example.com') && /お申し込みを受け付けました/.test(m.subject)) && mine.some((m) => to(m).includes('info@laruvisona.jp') && /セットの申し込み：スタンダード（月払い）/.test(m.subject)), JSON.stringify(mine.map((m) => [m.to, m.subject])));
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'mail.html'), mine.find((m) => /受け付けました/.test(m.subject))?.html ?? '');
});
await check('済んだあとの画面：使えるようになったことと、次にすること 4 つ', async () => {
  await p.goto(`${API}/laruHP/set?done=1`); await p.getByRole('heading', { name: 'お申し込みありがとうございます' }).waitFor(); is(/法人向けセット（スタンダード）/.test(await p.locator('.so-done-lead').innerText()), '名前'); eq(await p.locator('.so-next a').evaluateAll((xs) => xs.map((x) => x.getAttribute('href'))), ['/laruHP/dashboard', 'https://larubot.tokyo/start/bot', 'https://larubot.tokyo/call-next/start', 'https://larubot.tokyo/start/seo'], '次にすることの行き先'); await settle(); await shot('05-done');
});
await check('設定・ダッシュボード・アプリの API に、セットの名前が出る。LARU HP の機能は、そのまま使える', async () => {
  await p.goto(`${API}/laruHP/settings`); await p.getByText('法人向けセット（スタンダード）').first().waitFor(); await p.getByRole('link', { name: 'セットを変える' }).waitFor(); await shot('06-settings', { fullPage: false });
  await p.goto(`${API}/laruHP/dashboard`); await p.getByText('法人向けセット（スタンダード）').first().waitFor(); is(!/別契約（LARU HP のプランには含まれません）/.test(await p.locator('main, body').first().innerText()), '電話が別契約と出ている');
  const s = await p.evaluate(() => fetch('/api/account/status').then((r) => r.json())); eq([s.plan_label, s.effective_plan, s.billing_source], ['法人向けセット（スタンダード）', 'hp-bot-seo', 'stripe'], 'アプリの API');
  await p.goto(`${API}/laruHP/plans`); await p.getByText('いまは「法人向けセット（スタンダード）」をご契約中です').waitFor(); eq(await p.getByText('ご利用中', { exact: true }).count(), 0, '1 つずつのプランは「ご利用中」にしない');
});
await check('ダッシュボード：電話の番号の用意がまだなら、知らせて、larubot の用意の画面へ。払うと変わる・件数は、larubot が返しはじめたら出る', async () => {
  const at = async () => { await p.goto(`${API}/laruHP/dashboard`); await p.getByText('法人向けセット（スタンダード）').first().waitFor(); await settle(); await p.waitForTimeout(600); return p.getByTestId('set-call'); };
  eq(await (await at()).count(), 0, '知らせることが無いときは、何も出さない');
  await json(`${LARUBOT}/__test/hp/number-fee`, { cid: A, state: 'due' }); let el = await at(); await el.waitFor();
  is(/電話の番号の用意が、まだ始まっていません。\s*番号を用意する（用意代は、はじめの 1 回だけ 1,100円・税込）/.test(await el.innerText()), await el.innerText()); eq(await el.getByRole('link', { name: '番号を用意する' }).getAttribute('href'), 'https://larubot.tokyo/call-next/start', '行き先');
  await el.scrollIntoViewIfNeeded(); await shot('06b-dashboard-number', { fullPage: false });
  await json(`${LARUBOT}/__test/hp/number-fee`, { cid: A, state: 'paid' }); await json(`${LARUBOT}/__test/app-data`, { setCalls: { included: 130, used: 141, period_end: '2027-02-27T14:59:59Z' } }); el = await at(); await el.waitFor(); const said = await el.innerText();
  is(/電話の受付: 141 件（2月27日まで）。含む 130 件を 11 件こえました。こえた分は、1 件 88円（税込）です/.test(said) && /電話の番号を用意しています/.test(said) && !/まだ始まっていません/.test(said), said); await el.scrollIntoViewIfNeeded(); await shot('06c-dashboard-calls', { fullPage: false });
  await json(`${LARUBOT}/__test/hp/number-fee`, { cid: A, state: null }); await json(`${LARUBOT}/__test/app-data`, { setCalls: { included: 130, used: 12, period_end: '2027-02-27T14:59:59Z' } }); is(/電話の受付: 12 \/ 130 件（2月27日まで）$/.test((await (await at()).innerText()).trim()), '含む件数の中'); await json(`${LARUBOT}/__test/app-data`, { setCalls: null });
});
await check('変える：同じセットは押せない。小さいほうへは、いつからできるか。大きいほうへは、確かめてから替わる', async () => {
  await open(A); is((await p.locator('.so-sets label', { hasText: 'スタンダード' }).innerText()).includes('ご契約中'), 'ご契約中'); is(await pay.isDisabled(), '同じセット');
  await p.locator('#so-agree').check(); await choose('ライト'); await p.getByText('最低のご契約期間の途中です').waitFor(); is(await pay.isDisabled(), '小さいほうは押せない'); await shot('07-smaller');
  await again();
  const direct = await p.evaluate(async (cid) => { const x = await fetch('/api/stripe/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LARU-CID': cid }, body: JSON.stringify({ plan: 'set-lite', confirmed: true }) }); return [x.status, (await x.json()).code]; }, A); eq(direct, [409, 'set_min_term'], 'サーバーでも断る'); await again();
  const hpOnly = await p.evaluate(async (cid) => { const x = await fetch('/api/stripe/upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LARU-CID': cid }, body: JSON.stringify({ plan: 'hp', confirmed: true }) }); return [x.status, (await x.json()).code]; }, A); eq(hpOnly, [409, 'set_min_term'], '前の差し替えの口からも、小さいプランへは替えられない'); await again();
  eq((await row(A)).features.set, 'set-standard', '替わっていない');
  await p.locator('.so-pays label', { hasText: '年払い' }).click(); await choose('スタンダード'); is(!(await pay.isDisabled()) && /日割り/.test(await paper()), '同じセットの年払いへは替えられる'); await p.locator('.so-pays label', { hasText: '月払い' }).click();
  await choose('プロ'); is(/はじめの月は、無料のままです/.test(await paper()), await paper()); await pay.click(); await p.getByText('この内容に替えます。よろしいですか。').waitFor(); is(/現在: 法人向けセット（スタンダード） → 変更後: 法人向けセット（プロ）/.test(await p.locator('.so-notes').innerText()), await p.locator('.so-notes').innerText()); await shot('08-confirm');
  await again(); await p.getByRole('button', { name: 'この内容に替える' }).click(); await p.waitForURL(/done=1/); await p.getByText('法人向けセット（プロ）').first().waitFor();
  eq([(await row(A)).features.set, (await ent(A)).plan], ['set-pro', 'set-pro'], '控えと知らせ');
  const st = await json(`${STRIPE}/__test/state`); eq([st.prices[st.subs[sub.id].items.data[0].price.id].unit_amount, st.subs[sub.id].default_tax_rates[0].percentage, st.subs[sub.id].last_proration], [85000, 10, 'none'], 'Stripe の額・消費税・差額（はじめの月は取らない）');
});
/** larubot からの知らせ（署名つき）を、HP の受け口へ */
const tell = async (body) => (await fetch(`${API}/api/laru/events`, { method: 'POST', headers: { 'content-type': 'application/secevent+jwt' }, body: mintSecurityEvent(STATE, { port: Number(new URL(LARUBOT).port), type: 'https://larubot.tokyo/events/call-overage', body }) })).status;
const OVER = { period: { start: '2027-01-30', end: '2027-02-28' }, included: 300, used: 312, over: 12 };
const mailsTo = async (to, re) => (await json(`${MAIL}/__test`)).mails.filter((m) => [m.to].flat().join(',').includes(to) && re.test(m.subject));
await check('電話が月の件数をこえた分：次の請求に 1 行だけ足す（消費税つき）・お客さまへメール。こえていない月・同じ知らせ・合わない数では足さない', async () => {
  const lines = async () => Object.values((await json(`${STRIPE}/__test/state`)).items).filter((x) => x.metadata.cid === A);
  eq(await tell({ cid: A, period: { start: '2026-12-31', end: '2027-01-29' }, included: 300, used: 20, over: 0 }), 202, 'こえていない月'); eq((await lines()).length, 0, '足さない');
  eq(await tell({ cid: A, ...OVER }), 202, 'こえた月'); eq(await tell({ cid: A, ...OVER }), 202, '同じ期間がもう一度'); const x = await lines();
  eq([x.length, x[0].amount, x[0].currency, x[0].subscription, x[0].tax_rates[0].percentage, x[0].invoice], [1, 960, 'jpy', sub.id, 10, null], '足した行'); eq((await row(A)).features.call_over, { '2027-01-30': 12 }, '控え');
  const m = await mailsTo('owner@example.com', /月の件数を 12 件こえました/); is(m.length === 1 && /1,056円（税込）/.test(m[0].text) && /次のお支払い/.test(m[0].text), JSON.stringify(m.map((y) => y.text))); if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'mail-over.html'), m[0].html ?? '');
  eq(await tell({ cid: A, ...OVER, period: { start: '2027-03-01', end: '2027-03-29' }, over: 11 }), 400, '合わない数');
});
await check('やめたあと：larubot へも知らせる。画面から、もう一度申し込める', async () => {
  await json(`${STRIPE}/__test/subscription/${sub.id}`, { status: 'canceled' }); const r = await hook('customer.subscription.deleted', { ...sub, status: 'canceled' }); eq(r.json?.company, 'canceled', JSON.stringify(r.json));
  eq((await ent(A)).state, 'cancelled', 'larubot'); await open(A); is(!(await pay.isDisabled()), 'もう一度申し込める'); eq((await p.evaluate(() => fetch('/api/account/status').then((x) => x.json()))).plan_label ?? null, null, '終わったあとは、名前を出さない');
});
await check('別に契約しているサービスがある会社：申し込ませず、相談へ（サーバーでも断る）', async () => {
  await json(`${LARUBOT}/__test/hp/apart`, { cid: B, services: ['call', 'bot'] }); await open(B);
  is(/LARU CALL・LARUbot を、いま別にご契約中です/.test(await p.locator('.so-warn').innerText()), await p.locator('.so-warn').innerText()); is(await pay.isDisabled(), '押せない'); await shot('09-apart');
  const r = await p.evaluate(async (cid) => { const x = await fetch('/api/stripe/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LARU-CID': cid }, body: JSON.stringify({ plan: 'set-lite' }) }); return [x.status, (await x.json()).code]; }, B); eq(r, [409, 'set_apart'], 'サーバー');
  await p.locator('.so-warn').getByRole('link', { name: '相談する（無料）' }).click(); await p.waitForURL(/\/sets#ask/);
});
await check('電話の空きが、大きいセットにだけ足りない：そのセットだけ選べない。サーバーでも断る。どれも足りなければ、受け付けていないと出す', async () => {
  await json(`${LARUBOT}/__test/hp/apart`, { cid: B, services: ['call.pro.monthly'], reason: 'capacity_full' }); await open(B); await p.locator('#so-agree').check();
  await choose('プロ'); await p.getByText('プロは、電話の回線の空きを待っています。').waitFor(); is(await pay.isDisabled(), 'プロは押せない'); await shot('09-full'); await choose('スタンダード'); is(!(await pay.isDisabled()), 'スタンダードは申し込める'); eq(await p.getByText('電話の回線の空きを待っています').count(), 0, '文は消える');
  const r = await p.evaluate(async (cid) => { const x = await fetch('/api/stripe/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LARU-CID': cid }, body: JSON.stringify({ plan: 'set-pro' }) }); return [x.status, (await x.json()).code]; }, B); eq(r, [409, 'set_closed'], 'サーバー');
  await json(`${LARUBOT}/__test/hp/apart`, { cid: B, services: ['call'], reason: 'capacity_full' }); await open(B); is(/いまは新しいお申し込みを受け付けていません/.test(await p.locator('.so-warn').innerText()) && await pay.isDisabled(), await p.locator('.so-warn').innerText()); await json(`${LARUBOT}/__test/hp/apart`, { cid: B, services: [] });
});
await check('請求書（銀行振込）の契約：運営が入れる → 使える・larubot へも知らせる・はじめかたのメール → 終える', async () => {
  const ADMIN = fs.readFileSync(path.join(STATE, 'admin-secret'), 'utf8').trim(), staff = await b.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' }); await staff.route(`${API}/api/admin/**`, (r) => r.continue({ headers: { ...r.request().headers(), authorization: `Bearer ${ADMIN}` } }));
  const q = await staff.newPage(); q.setDefaultTimeout(20000); q.on('dialog', (d) => void d.accept()); await q.goto(`${API}/laruHP/admin`); await q.getByLabel('会社をさがす').fill(B); const card = q.getByTestId('operator-company').first(); await card.getByText(B).waitFor();
  await card.getByRole('button', { name: '請求書の契約を入れる' }).click(); await card.getByLabel('プラン').selectOption('set-standard'); await card.locator('input[type="email"]').fill('buyer@example.com'); if (SHOTS) await q.screenshot({ path: path.join(SHOTS, '11-operator.png') });
  await card.getByRole('button', { name: 'この内容で使えるようにする' }).click(); await card.getByText(/まで使えるようにしました。お客さまへ、はじめかたのメールを送りました/).waitFor(); await card.getByText('セット（スタンダード）').first().waitFor();
  const x = await row(B); eq([x.plan, x.subscription_status, x.billing_source, x.features.set], ['hp-bot-seo', 'active', 'manual', 'set-standard'], '控え'); is(/^\d{4}-\d{2}-\d{2}$/.test(x.features.invoice_until), x.features.invoice_until); eq([(await ent(B)).plan, (await ent(B)).state], ['set-standard', 'active'], 'larubot');
  is((await json(`${MAIL}/__test`)).mails.some((m) => [m.to].flat().includes('buyer@example.com') && /お申し込みを受け付けました/.test(m.subject) && /請求書（銀行振込）/.test(m.text)), 'はじめかたのメール');
  is(/請求書の契約：法人向けセット（スタンダード）/.test((await svc(`/laruhp_company_admin_notes?cid=eq.${B}&select=notes`))[0]?.notes ?? ''), '運営のメモに残る');
  // 電話のこえた分：請求書の契約では自動で請求せず、運営へ額を知らせる
  eq(await tell({ cid: B, period: { start: '2027-01-30', end: '2027-02-28' }, included: 130, used: 142, over: 12 }), 202, 'こえた分の知らせ'); const ops = await mailsTo('info@laruvisona.jp', /電話のこえた分：請求してください（12 件）/); is(ops.length === 1 && /次の請求書に足してください/.test(ops[0].text), JSON.stringify(ops.map((y) => y.text)));
  await json(`${LARUBOT}/__test/hp/apart`, { cid: B, services: [] }); await open(B); is(/請求書などで個別にご契約中です/.test(await p.locator('.so-warn').innerText()), await p.locator('.so-warn').innerText());
  await card.getByRole('button', { name: /請求書の契約：.*まで/ }).click(); await card.getByRole('button', { name: 'いま終わりにする' }).click(); await card.getByText(/を終わりにしました/).waitFor(); eq([(await row(B)).subscription_status, (await ent(B)).state], ['canceled', 'cancelled'], '終わり'); await staff.close();
});
await check('スマホの幅：はみ出さない・ボタンは指で押せる大きさ', async () => {
  await json(`${LARUBOT}/__test/hp/apart`, { cid: B, services: [] });
  for (const w of [390, 320]) {
    await p.setViewportSize({ width: w, height: 800 }); await open(B); const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); is(over <= 0, `${w}：${over}px はみ出す`);
    const small = await p.locator('.so button, .so .so-btn').evaluateAll((xs) => xs.filter((x) => x.getBoundingClientRect().height < 44).map((x) => x.textContent)); eq(small, [], `${w}：小さいボタン`); await shot(`10-sp-${w}`);
    await p.goto(`${API}/laruHP/set?done=1`); await p.locator('.so-next').waitFor(); is(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}：済んだあとの画面`);
  }
});
if (errors.length) { ng.push('画面の誤り'); console.log('NG｜画面の誤り', errors); }
await b.close(); await clean();
console.log(ng.length ? `NG ${ng.length} 件（OK ${good} 件）` : `すべて OK（${good} 件）`);
process.exit(ng.length ? 1 : 0);
