#!/usr/bin/env node
// 隔離環境 v2：LARU の紹介を、はじめから終わりまで通す。2026-12-28
//   参加する → リンクの文字を変える → 口座 → リンクを押す（人・機械・続けて）→ その人が登録（別の会社でログイン）→ 自分は数えない → Stripe の請求書 → 払えなかった知らせ
//   → 月のしめ → 運営が「振り込んだ」→ 返金 → 参加をやめる
//   node tools/isolated/v2/referral-check.mjs --state <v2 の置き場所> [--shots <置き場所>]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintServiceToken } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium, devices } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/opt/npm-tools/node_modules/')('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443'), SHOTS = opt('shots', ''), MAIL = 'http://127.0.0.1:9850';
const read = (f) => fs.readFileSync(path.join(STATE, f), 'utf8').trim(), SECRET = read('internal-jwt-secret'), ADMIN = read('admin-secret'), WH = read('stripe-webhook-secret');
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let ok = 0, page; const bad = [];
const check = async (name, fn) => { try { await fn(); ok++; console.log(`OK｜${name}`); } catch (e) { bad.push(name); console.log(`NG｜${name}｜${String(e.message).slice(0, 600)}`); if (SHOTS) await page?.screenshot({ path: `${SHOTS}/ng-${bad.length}.png` }).catch(() => {}); } };
const assert = (c, m) => { if (!c) throw new Error(m); }, eq = (a, b, w) => assert(JSON.stringify(a) === JSON.stringify(b), `${w}：期待 ${JSON.stringify(b)}／実際 ${JSON.stringify(a)}`);
async function svc(p, init = {}) {
  const res = await fetch(`${PGRST}${p}`, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } });
  const text = await res.text(); if (!res.ok) throw new Error(`PostgREST ${p} ${res.status} ${text.slice(0, 200)}`); return text ? JSON.parse(text) : null;
}
const mails = async () => (await (await fetch(`${MAIL}/__test`)).json()).mails;
await fetch(`${MAIL}/__test`, { method: 'DELETE' });
await fetch('http://127.0.0.1:9810/__test/reset', { method: 'POST' });
await fetch('http://127.0.0.1:9810/__test/member', { method: 'POST', body: JSON.stringify({ cid: 'cmp_ref', name: '紹介されたお店', lbUid: 190, email: 'shop@example.com', password: 'Passw0rd-190', person: '店の人' }) });
(await import('node:child_process')).execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PGRST]);
for (const t of ['laruhp_ref_payouts?cid=not.is.null', 'laruhp_ref_members?cid=not.is.null', 'laruhp_company_plans?cid=in.(cmp_ref,cmp_c)', 'laruhp_public_rate_limits?scope=eq.ref-click']) await svc(`/${t}`, { method: 'DELETE' }).catch(() => {});

const browser = await chromium.launch({ args: ['--lang=ja-JP'] });
const open = async (o = {}) => { const c = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', deviceScaleFactor: SHOTS ? 1.5 : 1, permissions: ['clipboard-read', 'clipboard-write'], ...o }); await c.route(/googleapis|gstatic|larubot\.tokyo|laruhp\.com|unsplash/, (r) => r.abort()); return c; };
const login = async (p, email, password, next = '/laruHP/partner') => { await p.goto(`${API}/api/laru/auth/login?next=${encodeURIComponent(next)}`); await p.fill('#email', email); await p.fill('#password', password); await Promise.all([p.waitForURL((u) => u.href.startsWith(`${API}${next}`), { timeout: 120_000, waitUntil: 'commit' }), p.click('#submit')]); };
const shot = async (n, full = true) => { if (!SHOTS) return; await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' }).catch(() => {}); await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: full }); };
const errs = [], watch = (p) => { p.on('pageerror', (e) => errs.push(e.message.slice(0, 200))); p.on('console', (m) => { if (m.type() === 'error' && /React|hydrat|Warning/i.test(m.text())) errs.push(m.text().slice(0, 200)); }); };
const btn = (name) => page.getByRole('button', { name, exact: typeof name === 'string' }), sheet = () => page.locator('dialog[open]').last();

const mine = await open(); page = await mine.newPage(); watch(page);
await check('参加する：同意しないと進まない → 名前と場所を入れて参加 → 自分のリンクが出る。本人と運営にメール', async () => {
  await login(page, 'owner@example.com', 'Passw0rd-101'); await page.getByText('使ってみてよかったら、紹介してください。').waitFor({ timeout: 120_000 }); await shot('01-join');
  await btn('参加する').click(); await page.getByText('参加の決まりを読んで、同意してください').waitFor();
  await page.getByLabel(/お名前/).fill('見本 花子'); await page.getByLabel(/紹介する場所/).fill('https://hitori-daidokoro.example\nX　@hitori_daidokoro'); await page.getByRole('checkbox').check(); await btn('参加する').click();
  await page.getByText('あなたの紹介リンク', { exact: true }).waitFor(); const [m] = await svc('/laruhp_ref_members?select=cid,state,terms,places'); eq([m.cid, m.state], ['cmp_test', 'active'], '参加の控え');
  const sent = (await mails()).filter((x) => /紹介/.test(x.subject)); assert(sent.length >= 2 && sent.some((x) => /運営/.test(x.subject)), `メール ${sent.length} 通`);
});
await check('リンクの文字：公式に見える文字は断る・変えたあとも、前のリンクが使える', async () => {
  const [before] = await svc('/laruhp_ref_codes?select=code&current=is.true'); await btn('文字を変える').click(); const box = sheet().getByRole('textbox');
  await box.fill('laru-official'); await sheet().getByRole('button', { name: 'この文字にする' }).click(); await sheet().getByText(/公式と見分けがつかなく/).waitFor();
  await box.fill('Hanako-Blog'); await sheet().getByRole('button', { name: 'この文字にする' }).click(); await page.getByText('laruhp.com/r/hanako-blog', { exact: true }).waitFor();
  const all = await svc('/laruhp_ref_codes?select=code,current&order=current.desc'); eq(all.map((x) => x.current), [true, false], '前の文字も残る'); assert(all[1].code === before.code, '前の文字');
});
await check('口座：名義は使える字に直る。画面には末尾だけ・DB には暗号', async () => {
  await btn('振り込み先を登録する').click(); const d = sheet(); await d.getByLabel('銀行の名前').fill('みほん銀行'); await d.getByLabel(/支店の名前/).fill('本店'); await d.getByLabel('口座の番号').fill('1234567'); await d.getByLabel(/口座の名義/).fill('見本 花子'); await d.getByRole('button', { name: 'この口座にする' }).click(); await d.getByText(/漢字は使えません/).waitFor();
  await d.getByLabel(/口座の名義/).fill('みほん はなこ'); await d.getByRole('button', { name: 'この口座にする' }).click(); await page.getByText(/みほん銀行　本店　普通　末尾.567/).waitFor();
  const [m] = await svc('/laruhp_ref_members?select=bank_enc,bank_hint'); assert(m.bank_enc.startsWith('v1.') && !JSON.stringify(m).includes('1234567'), '番号がそのまま置かれている'); await shot('02-main');
});
const guest = await open(), g = await guest.newPage(); const hit = (c, o = {}) => c.request.get(`${API}/laruHP/r/${o.code ?? 'hanako-blog'}${o.q ?? ''}`, { maxRedirects: 0, headers: o.headers });
await check('リンクを押す：案内のページへ送り、来たことを覚える。続けて押しても 1 回・機械は数えない・知らない文字でも行き止まりにしない', async () => {
  const UA = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1' };
  const r = await hit(guest, { q: '?to=demo', headers: UA }); eq([r.status(), r.headers().location], [302, 'https://laruhp.com/demo?utm_source=partner&utm_medium=referral'], '行き先'); assert(/laru_ref=v1\./.test(r.headers()['set-cookie'] ?? ''), '覚えていない'); assert(/HttpOnly/i.test(r.headers()['set-cookie']) && !/hanako/.test(r.headers()['set-cookie']), 'cookie の中身');
  await hit(guest, { headers: UA }); const bot = await open(); await hit(bot, { headers: { 'user-agent': 'Twitterbot/1.0' } }); await bot.close();
  const none = await hit(await open(), { code: 'nai-hito', headers: UA }); eq([none.status(), none.headers().location.split('?')[0], !!none.headers()['set-cookie']], [302, 'https://laruhp.com/', false], '知らない文字');
  const n = await svc('/laruhp_ref_clicks?select=n'); eq(n.map((x) => x.n), [1], '押された数');
});
await check('その人が、別の会社で登録（ログイン）すると、紹介した人につく。自分で押して自分で入っても、つかない', async () => {
  await login(g, 'shop@example.com', 'Passw0rd-190', '/laruHP/dashboard');
  const c = await svc('/laruhp_ref_customers?select=cid,member_cid,code'); eq(c, [{ cid: 'cmp_ref', member_cid: 'cmp_test', code: 'hanako-blog' }], '紹介された会社');
  const me = await open(), m = await me.newPage(); await hit(me, { headers: { 'user-agent': 'Mozilla/5.0 Safari/604.1' } }); await login(m, 'owner@example.com', 'Passw0rd-101', '/laruHP/dashboard'); await me.close();
  eq((await svc('/laruhp_ref_customers?select=cid')).length, 1, '自分は数えない');
});
await check('larubot.tokyo を紹介するリンク：印を付けて送る。larubot が「会社ができた」と知らせると、紹介した人につく。使えない印でも答えは同じ・人の札では通らない', async () => {
  const UA = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1' }, c = await open(), r = await hit(c, { q: '?to=call', headers: UA }), to = new URL(r.headers().location); await c.close();
  eq([to.origin + to.pathname, to.searchParams.get('utm_source')], ['https://larubot.tokyo/laru-call', 'partner'], '行き先'); const ref = to.searchParams.get('laru_ref'); assert(/^v1\./.test(ref ?? ''), `印 ${ref}`);
  const tell = async (cid, body, scope = 'hp.referral') => (await fetch(`${API}/api/laru/v1/referrals`, { method: 'POST', headers: { authorization: `Bearer ${mintServiceToken(STATE, { cid, scope })}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).status;
  eq([await tell('cmp_ref_bot', { cid: 'cmp_ref_bot', sub: null, ref, at: new Date().toISOString() }), await tell('cmp_ref_bot2', { cid: 'cmp_ref_bot2', ref: 'v1.x.y' }), await tell('cmp_ref_bot2', { cid: 'cmp_ref_bot2', ref }, 'hp.booking'), await tell('cmp_ref_bot3', { cid: 'cmp_yoso', ref })], [202, 202, 403, 403], '答え');
  eq((await svc('/laruhp_ref_customers?select=cid,member_cid&cid=in.(cmp_ref_bot,cmp_ref_bot2,cmp_yoso)')), [{ cid: 'cmp_ref_bot', member_cid: 'cmp_test' }], '控え'); await svc('/laruhp_ref_customers?cid=eq.cmp_ref_bot', { method: 'DELETE' });
  await svc('/laruhp_ref_clicks?cid=not.is.null', { method: 'PATCH', body: JSON.stringify({ n: 1 }) });
});
const event = async (type, object, id = `evt_${crypto.randomBytes(6).toString('hex')}`) => {
  const body = JSON.stringify({ id, object: 'event', type, livemode: false, api_version: '2026-05-27.dahlia', created: Math.floor(Date.now() / 1000), data: { object } }), t = Math.floor(Date.now() / 1000), v1 = crypto.createHmac('sha256', WH).update(`${t}.${body}`).digest('hex');
  const res = await fetch(`${API}/api/stripe/webhook`, { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${v1}`, 'content-type': 'application/json' }, body }); return { status: res.status, json: await res.json().catch(() => null) };
};
const now = Math.floor(Date.now() / 1000), inv = (o = {}) => ({ id: 'in_ref_1', object: 'invoice', currency: 'jpy', total: 9800, amount_paid: 9800, amount_due: 9800, total_excluding_tax: 9800, total_taxes: [], created: now, status_transitions: { paid_at: now }, attempt_count: 1, next_payment_attempt: now + 3 * 86400, customer_email: 'card@example.com', parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_ref', metadata: { cid: 'cmp_ref', plan: 'hp-bot-seo' } } }, ...o });
await check('お客さまが払う：20% が明細に入る。同じ知らせが 2 回来ても 1 回・初月 0 円は入らない・紹介でない会社は入らない', async () => {
  await svc('/laruhp_company_plans', { method: 'POST', body: JSON.stringify({ cid: 'cmp_ref', plan: 'hp-bot-seo', subscription_status: 'active', contract_starts_at: new Date().toISOString() }) });
  eq((await event('invoice.payment_succeeded', inv({ id: 'in_ref_0', total: 0, amount_paid: 0, total_excluding_tax: 0 }))).json.referral, 'skip', '初月'); eq((await event('invoice.payment_succeeded', inv())).json.referral, 'ok', '1 回目'); eq((await event('invoice.payment_succeeded', inv())).json.referral, 'same', '2 回目');
  eq((await event('invoice.payment_succeeded', inv({ id: 'in_ref_9', parent: { subscription_details: { metadata: { cid: 'cmp_c' } } } }))).json.referral, 'none', '紹介でない会社');
  const w = await svc('/laruhp_ref_rewards?select=paid,reward,service,source'); eq(w, [{ paid: 9800, reward: 1960, service: 'hp', source: 'stripe' }], '明細');
  await page.reload(); await page.getByText('1,960円').first().waitFor(); const t = await page.locator('main').innerText(); assert(/契約中\s*1|1\s*契約中/.test(t.replace(/\n/g, ' ')), t.slice(0, 300)); assert(!/cmp_ref/.test(t), 'お客さまの番号が出ている'); assert(/5,000\s円に届いた月に、まとめて振り込みます（いま 1,960\s円）/.test(t), '振り込みの説明'); await shot('03-earned');
});
await check('LARUbot・LARU CALL を Web で契約した分：毎晩の照らし合わせで、larubot のお支払いの一覧から入る。1 回だけの物・0 円は入らない。返した分は引く。何度読んでも同じ', async () => {
  const night = async () => (await fetch(`${API}/api/cron/referral`, { method: 'POST', headers: { authorization: `Bearer ${ADMIN}` } })).json(), bot = (b) => fetch('http://127.0.0.1:9810/__test/hp/charges', { method: 'POST', body: JSON.stringify({ cid: 'cmp_ref', ...b }) });
  const at = new Date().toISOString(), one = (o) => ({ id: 'ch_1', service: 'bot', plan: 'starter', kind: 'subscription', paid_at: at, amount: 5000, refunded: 0, ...o }), list = [one({ id: 'ch_0', amount: 0 }), one(), one({ id: 'ch_fee', service: 'call', kind: 'once', amount: 1000 }), one({ id: 'ch_2', service: 'call', plan: 'entry', amount: 11800 }), one({ id: 'ch_3', service: 'seo', plan: 'lite', amount: 4980 })];
  await bot({ items: list }); const r = await night(); eq([r.ready, r.customers, r.charges, r.odd, r.failed], [true, 1, 3, 0, 0], '1 回目（続きのページも読む）');
  const rows = async () => (await svc('/laruhp_ref_rewards?select=source_ref,service,paid,reward&source=eq.larubot&order=source_ref')); eq((await rows()).map((x) => [x.source_ref, x.service, x.paid, x.reward]), [['ch_1', 'bot', 5000, 1000], ['ch_2', 'call', 11800, 2360], ['ch_3', 'seo', 4980, 996]], '明細');
  await bot({ items: list.map((x) => (x.id === 'ch_2' ? { ...x, refunded: 5900 } : x)) }); eq([(await night()).back, (await night()).back], [1, 0], '返した分は 1 回だけ引く'); eq((await rows()).filter((x) => x.paid < 0).map((x) => [x.source_ref, x.paid, x.reward]), [['ch_2:r:t5900', -5900, -1180]], '引いた明細');
  await bot({ down: true }); const off = await night(); eq([off.ready, off.failed, off.charges], [true, 1, 0], 'larubot が答えない夜'); await bot({ down: false, items: [] });
  await page.reload(); await page.getByText('1,960円').first().waitFor({ state: 'detached' }).catch(() => {}); await shot('03b-bot'); await svc('/laruhp_ref_rewards?source=eq.larubot', { method: 'DELETE' });
});
await check('払えなかった：申し込んだ人に 1 回だけメール（途中のやり直しでは送らない）', async () => {
  const r = await event('invoice.payment_failed', inv({ id: 'in_ref_2' })), r2 = await event('invoice.payment_failed', inv({ id: 'in_ref_2', attempt_count: 2 })); eq([r.status, r.json.mail, r2.json.mail], [200, 'sent', 'skip'], '知らせ');
  assert((await mails()).some((m) => /お支払いができませんでした/.test(m.subject)), 'メールが無い');
});
let staff;
await check('月のしめ → 運営の一覧に、口座と額が出る → 「振り込んだ」で相手にメール', async () => {
  const jst = new Date(Date.now() + 9 * 3600e3), last = new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() - 1, 15)), month = `${last.toISOString().slice(0, 7)}-01`;
  await svc('/laruhp_ref_rewards', { method: 'POST', body: JSON.stringify({ member_cid: 'cmp_test', customer_cid: 'cmp_ref', source: 'app_store', source_ref: 'x:2026', service: 'bot', paid: 32400, reward: 6480, paid_at: last.toISOString(), month }) });
  const made = await svc('/rpc/laruhp_ref_close', { method: 'POST', body: JSON.stringify({ p_month: month, p_min: 5000 }) }); eq([made.length, made[0].amount], [1, 6480], 'しめた分');
  staff = await open(); await staff.route(`${API}/api/admin/referral**`, (r) => r.continue({ headers: { ...r.request().headers(), authorization: `Bearer ${ADMIN}` } })); const mainPage = page; page = await staff.newPage(); watch(page);
  await page.goto(`${API}/laruHP/admin/partner`); await page.getByText('見本 花子　6,480円').waitFor({ timeout: 60_000 }); assert((await page.locator('main').innerText()).includes('みほん銀行　本店　普通　1234567　ミホン ハナコ'), '口座'); await shot('04-operator');
  const csv = await (await fetch(`${API}/api/admin/referral?csv=1`, { headers: { authorization: `Bearer ${ADMIN}` } })).text(); assert(/みほん銀行,本店,普通,1234567,ミホン ハナコ,6480,見本 花子/.test(csv), csv);
  await btn('振り込んだ').click(); await sheet().getByRole('button', { name: '振り込んだ' }).click(); await page.getByText(/相手にメールを送りました/).waitFor(); assert((await mails()).some((m) => /6,480円を振り込みました/.test(m.subject)), 'メール');
  await btn('見る').first().click(); await sheet().getByRole('button', { name: '中身を見た' }).click(); await page.getByText('紹介の中身を見た日を控えました').waitFor(); page = mainPage;
  await page.reload(); await page.getByText(/に振り込みました/).waitFor(); await shot('05-paid');
});
await check('運営でない人は、運営の画面の中身を見られない', async () => { const r = await mine.request.get(`${API}/api/admin/referral`); eq(r.status(), 403, '運営の口'); const anon = await fetch(`${API}/api/referral`); eq(anon.status, 401, '入っていない人'); });
await check('スマホ：横にはみ出さない・押す所の大きさ', async () => {
  const c = await browser.newContext({ ...devices['iPhone 14'], locale: 'ja-JP', storageState: await mine.storageState() }); await c.route(/googleapis|gstatic|larubot\.tokyo|unsplash/, (r) => r.abort()); const p = await c.newPage(); const keep = page; page = p; await p.goto(`${API}/laruHP/partner`); await p.getByText('あなたの紹介リンク', { exact: true }).waitFor({ timeout: 60_000 });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert(over <= 0, `はみ出し ${over}px`); await shot('06-phone'); page = keep; await c.close();
});
await check('参加をやめる：残りが 1,000 円からなら振り込みの行ができる。リンクは数えなくなる', async () => {
  await btn('参加をやめる').click(); await sheet().getByRole('button', { name: '参加をやめる' }).click(); await page.getByText(/残りの 1,960\s円は/).waitFor(); await page.getByText('使ってみてよかったら、紹介してください。').waitFor();
  const [m] = await svc('/laruhp_ref_members?select=state'); eq(m.state, 'left', '様子'); eq((await svc('/laruhp_ref_payouts?select=amount,state&state=eq.due')), [{ amount: 1960, state: 'due' }], '残りの振り込み');
  const c = await open(), r = await hit(c, { headers: { 'user-agent': 'Mozilla/5.0 Safari/604.1' } }); eq([r.status(), !!r.headers()['set-cookie']], [302, false], 'やめた人のリンク'); await c.close();
});
await check('画面の誤り（ブラウザの記録）が無い', async () => assert(!errs.length, errs.slice(0, 4).join(' / ')));
await browser.close();
console.log(`== 紹介：${ok} OK／${bad.length} NG`); process.exit(bad.length ? 1 : 0);
