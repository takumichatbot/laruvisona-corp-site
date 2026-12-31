#!/usr/bin/env node
/*
  契約中の会社が、画面からプランを変える（2026-12-31）：公開の窓から申し込む → 制作スタジオへ戻る → ホームで大きいプランへ → 料金のページで年払いへ → 年払いのまま、また大きいプランへ → 年払いの途中は、小さいほう・月払いへは替えられない
    node tools/isolated/v2/plan-change-check.mjs --state <v2 の置き場所> [--shots <写真の置き場所>]
  隔離環境 v2 だけで動く。本物の Stripe・larubot には出ない
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';

const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = 'http://127.0.0.1:3330', PGRST = 'http://127.0.0.1:55443', LARUBOT = 'http://127.0.0.1:9810', STRIPE = 'http://127.0.0.1:9830', SHOTS = opt('shots', '');
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), HOOK = fs.readFileSync(path.join(STATE, 'stripe-webhook-secret'), 'utf8').trim();
const { chromium } = createRequire(import.meta.url)('playwright');
let good = 0; const ng = [];
const check = async (name, fn) => { try { const r = await fn(); good++; console.log(`OK｜${name}${r ? `｜${r}` : ''}`); } catch (e) { ng.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 500)}`); if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `ng-${ng.length}.png`), fullPage: true }).catch(() => {}); } };
const is = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`); };
const json = (u, body) => fetch(u, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then((r) => r.json());
const svc = async (pathname, init = {}) => {
  const r = await fetch(`${PGRST}${pathname}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } });
  const t = await r.text(); if (!r.ok) throw new Error(`PostgREST ${pathname} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
};
const again = () => svc('/hp_public_rate_limits?scope=eq.plan-billing', { method: 'DELETE' });   // 1 分に 1 回の決まりを、確かめのために空ける
const A = `cmp_plan_${Date.now().toString(36)}`, NAME = 'プランの確かめの会社';
const clean = async () => { await svc('/sites?company_public_id=like.cmp_plan*', { method: 'DELETE' }); await svc('/laruhp_company_plans?cid=like.cmp_plan*', { method: 'DELETE' }); };
await clean(); await json(`${LARUBOT}/__test/member`, { cid: A, name: NAME, lbUid: 101, perm: 'admin' });

const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
await ctx.addInitScript(() => { try { localStorage.setItem('laruhp_tour_done', new Date().toISOString()); } catch { /* 使えない所 */ } });
const p = await ctx.newPage(); p.setDefaultTimeout(30000);
const errors = [], asked = []; p.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); p.on('dialog', (d) => { asked.push(d.message()); void d.accept(); });
await ctx.route('https://checkout.stripe.test/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>stripe</h1>' }));
const shot = async (n) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: true }); }, settle = async () => { await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(500); };
const hook = async (type, object) => {
  const payload = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, object: 'event', type, created: Math.floor(Date.now() / 1000), livemode: false, data: { object } }), t = Math.floor(Date.now() / 1000);
  const r = await fetch(`${API}/api/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${crypto.createHmac('sha256', HOOK).update(`${t}.${payload}`).digest('hex')}` }, body: payload });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const row = async () => (await svc(`/laruhp_company_plans?cid=eq.${A}&select=plan,subscription_status,billing_source`))[0];
let sub = null; const inStripe = async () => { const s = (await json(`${STRIPE}/__test/state`)).subs[sub.id]; return [s.items.data[0].price.id, s.last_proration]; };
const site = (await svc('/sites', { method: 'POST', body: JSON.stringify({ name: 'プランの見本', slug: `plan-${Date.now().toString(36)}`, company_public_id: A, industry: 'construction', blocks_json: { v: 2, pages: [{ id: 'p', name: 'ホーム', slug: '', blocks: [{ id: 'h', type: 'hero', data: { heading: '庭のある家を、つくる。', subheading: '', btnText: '相談する', btnUrl: '#contact', bgImage: 'https://img.example.com/a.jpg' } }] }] }, seo_json: {}, settings_json: {} }) }))[0];

await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101');
await Promise.all([p.waitForURL((u) => u.pathname.startsWith('/laruHP/'), { timeout: 120000 }), p.click('#submit')]); await settle();
eq(await p.evaluate(async (c) => (await fetch('/api/laru/auth/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid: c }) })).status, A), 200, '会社を開く');
const home = async () => { await p.goto(`${API}/laruHP/dashboard`); await p.getByTestId('home-plan').waitFor(); await settle(); };

await check('公開する → プランを選ぶ → お支払いの画面へ。戻り先は、そのサイトの制作スタジオ', async () => {
  await home(); await p.getByRole('button', { name: '公開する' }).first().click(); const w = p.getByRole('dialog', { name: 'プランを選んで、公開する' }); await w.waitFor(); await shot('01-choose'); await again();
  await w.getByRole('button', { name: /HP単体/ }).click(); await p.waitForURL(/checkout\.stripe\.test/);
  const st = await json(`${STRIPE}/__test/state`), s = Object.values(st.sessions).find((x) => x.metadata.cid === A);
  is(new RegExp(`/laruHP/studio\\?siteId=${site.id}&step=edit&payment=success$`).test(s.success_url), s.success_url); eq([s.price, s.coupon], ['price_hp', 'coupon_first'], '月払い・初月無料');
  const done = await json(`${STRIPE}/__test/complete`, { session: s.id }); sub = done.subscription; eq((await hook('checkout.session.completed', done.session)).status, 200, '知らせ');
  eq(await row(), { plan: 'hp', subscription_status: 'active', billing_source: 'stripe' }, '控え');
});
await check('ホーム：チャットの付いたプランへ。変わったら「プランを変えました」。月払いのまま、差額は次の請求', async () => {
  await home(); is(/HP単体/.test(await p.getByTestId('home-plan').innerText()), 'いまのプラン'); asked.length = 0; await again();
  await p.getByRole('button', { name: 'チャットの付いたプランに変える' }).click(); await p.getByText('プランを変えました').waitFor(); await shot('02-changed');
  is(/現在: HP単体 → 変更後: HP \+ Bot Standard/.test(asked[0]) && /日割りで次回の請求/.test(asked[0]), asked[0]); is(/HP \+ Bot Standard/.test(await p.getByTestId('home-plan').innerText()), 'ご契約');
  is(!/変えられませんでした/.test(await p.locator('main').first().innerText()), '変わったのに、失敗と出ている'); eq(await inStripe(), ['price_hp_bot', 'create_prorations'], 'Stripe'); eq((await row()).plan, 'hp-bot', '控え');
});
await check('料金のページ：いまのプランと、管理画面へ戻る道が出る。初月無料とは書かない', async () => {
  await p.goto(`${API}/laruHP/plans`); await p.getByTestId('plans-current').waitFor(); await settle(); await shot('03-plans');
  is(/いまは「HP \+ Bot Standard」をご契約中です/.test(await p.getByTestId('plans-current').innerText()), await p.getByTestId('plans-current').innerText());
  is(await p.getByRole('link', { name: '管理画面へ戻る' }).count() === 1 && await p.getByRole('link', { name: 'ログイン' }).count() === 0, '上の帯'); eq(await p.locator('#plan-table').getByText('初月無料', { exact: true }).count(), 0, '初月無料'); eq(await p.locator('#plan-table').getByText('ご利用中').count(), 1, 'ご利用中');
});
/** 料金のページのボタンは、laruvisona.jp へ移ってから申し込む作り（app/laruHP/plans/page.tsx の checkoutOnAppOrigin）なので、ここでは、同じ呼び出しを画面の中からする */
const order = (body) => p.evaluate(async ([cid, x]) => { const r = await fetch('/api/stripe/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LARU-CID': cid }, body: JSON.stringify(x) }); return { status: r.status, ...(await r.json()) }; }, [A, body]);
await check('年払いへ：いまのプランを「年払いに変える」。きょう 1 年分と、税込の額を見せてから', async () => {
  await p.getByRole('button', { name: /^年払い/ }).click(); await p.locator('#plan-table').getByRole('button', { name: '年払いに変える →' }).waitFor(); await shot('04-yearly');
  const q = await order({ plan: 'hp-bot', billing: 'annual' }), text = (q.notes ?? []).join('\n'); eq([q.status, q.needsConfirm], [409, true], JSON.stringify(q));
  is(/HP \+ Bot Standard（月払い） → 変更後: HP \+ Bot Standard（年払い）/.test(text) && /きょうから新しい 1 年分（[\d,]+円・税別[\d,]+円）/.test(text) && !/次回の請求/.test(text), text);
  await again(); eq((await order({ plan: 'hp-bot', billing: 'annual', confirmed: true })).upgraded, true, '替わった'); eq(await inStripe(), ['price_hp_bot_annual', 'always_invoice'], 'Stripe'); return text.split('\n').at(-1);
});
await check('年払いのまま、大きいプランへ（月払いに戻さない）。差額は、きょう', async () => {
  await home(); asked.length = 0; await again(); await p.getByRole('button', { name: '記事も付いたプランに変える' }).click(); await p.getByText('プランを変えました').waitFor();
  is(/年払い/.test(asked[0]) && /きょうお支払いいただきます/.test(asked[0]), asked[0]); eq(await inStripe(), ['price_hp_bot_seo_annual', 'always_invoice'], 'Stripe'); eq((await row()).plan, 'hp-bot-seo', '控え');
});
await check('年払いの途中：小さいプラン・月払いへは替えられない。いつからできるかを出す', async () => {
  await again(); const said = [];
  for (const x of [{ plan: 'hp', billing: 'annual' }, { plan: 'hp-bot-seo', billing: 'monthly' }, { plan: 'hp', billing: 'monthly', confirmed: true }]) { const r = await order(x); eq([r.status, r.code], [409, 'set_min_term'], JSON.stringify(r)); said.push(r.error); }
  is(said.every((x) => /年払いの途中です。小さいプランや月払いへは、次の更新日（\d+年\d+月\d+日）からできます/.test(x)), said.join('\n')); eq((await inStripe())[0], 'price_hp_bot_seo_annual', '替わっていない');
  await p.goto(`${API}/laruHP/plans`); await p.getByTestId('plans-current').waitFor(); await settle(); await p.getByRole('button', { name: /^年払い/ }).click(); eq(await p.locator('#plan-table').getByRole('button', { name: '年払いに変える →' }).count(), 0, '年払いの会社には出さない'); return said[0];
});
await check('画面のエラーが無い', async () => eq(errors, [], 'エラー'));
await clean(); await b.close();
console.log(`${good} 件 OK${ng.length ? `・${ng.length} 件 NG：${ng.join('／')}` : ''}`); process.exit(ng.length ? 1 : 0);
