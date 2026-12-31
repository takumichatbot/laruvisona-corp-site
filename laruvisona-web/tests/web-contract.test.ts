import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type Stripe from 'stripe';
import { changeWebContract, contractView, endingAt, readWebContract, receiptsOf, webSubId } from '../lib/hp-account/web-contract';
import { endingMail, sendEnding } from '../lib/hp-account/billing-mail';
import { isGoneCompany } from '../lib/hp-account/company-gone';
import { contractBlocks } from '../lib/app-screens/hp/contract';
import type { CompanyStripeRow } from '../lib/hp-account/plan';

/** Web で申し込んだ契約（Stripe）の様子・解約・解約をやめる・領収書（lib/hp-account/web-contract.ts）。2026-12-31 */
const T = (iso: string) => Math.floor(Date.parse(iso) / 1000), CID = 'cmp_a';
const sub = (o: Record<string, unknown> = {}, every = 'month') => ({ id: 'sub_1', status: 'active', metadata: { cid: CID, plan: 'hp-bot' }, start_date: T('2026-05-01T00:00:00Z'), cancel_at: null, cancel_at_period_end: false,
  items: { data: [{ price: { recurring: { interval: every } }, current_period_start: T('2027-01-01T00:00:00Z'), current_period_end: T('2027-02-01T00:00:00Z') }] }, ...o }) as unknown as Stripe.Subscription;
const row = (o: Partial<CompanyStripeRow> = {}): CompanyStripeRow => ({ plan: 'hp-bot', subscription_status: 'active', billing_source: 'stripe', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', contract_starts_at: null, store_ref: null, ...o });
const bill = (o: Record<string, unknown> = {}) => ({ id: 'in_1', status: 'paid', amount_paid: 6028, created: T('2027-01-01T00:00:00Z'), status_transitions: { paid_at: T('2027-01-01T01:00:00Z') }, hosted_invoice_url: 'https://invoice.stripe.com/i/x', ...o }) as unknown as Stripe.Invoice;
const NOW = new Date('2027-01-10T00:00:00Z');
function api(s: Stripe.Subscription, bills: Stripe.Invoice[] = []) {
  const calls: Array<[string, unknown]> = [], now = { s };
  return { calls, now, subscriptions: {
    retrieve: async () => now.s,
    update: async (_id: string, p: Stripe.SubscriptionUpdateParams) => { calls.push(['update', p]); const end = p.cancel_at_period_end ? T('2027-02-01T00:00:00Z') : null; now.s = { ...now.s, ...('cancel_at_period_end' in p ? { cancel_at_period_end: !!p.cancel_at_period_end, cancel_at: end } : { cancel_at: null }) } as Stripe.Subscription; return now.s; },
  }, invoices: { list: async (p: Stripe.InvoiceListParams) => { calls.push(['list', p]); return { data: bills }; } } };
}

test('いまの様子：次の更新日・最低のご契約期間・解約の手続きが済んだあと', () => {
  const v = contractView(sub(), [], row(), NOW)!;
  assert.deepEqual([v.plan, v.set, v.status, v.every, v.until, v.endsAt, v.cancelableFrom], ['hp-bot', null, 'active', 'month', '2027-02-01T00:00:00.000Z', null, null]);
  assert.equal(contractView(sub({ start_date: T('2026-12-01T00:00:00Z') }), [], row(), NOW)!.cancelableFrom, '2027-06-01T00:00:00.000Z', '6 か月のあいだは、解約できる日を出す');
  const done = contractView(sub({ start_date: T('2026-12-01T00:00:00Z'), cancel_at_period_end: true }), [], row(), NOW)!;
  assert.deepEqual([done.endsAt, done.cancelableFrom], ['2027-02-01T00:00:00.000Z', null], '手続きが済んだら、いつまで使えるか');
  assert.equal(endingAt(sub({ cancel_at: T('2027-01-20T00:00:00Z') })), T('2027-01-20T00:00:00Z'), '日を決めた解約');
  assert.equal(contractView(sub({ status: 'canceled' }), [], row(), NOW), null, '終わった契約'); assert.equal(contractView(sub({ status: 'unpaid' }), [], row(), NOW)!.status, 'past_due');
  assert.equal(contractView(sub({}, 'year'), [], row({ plan: 'hp-bot-seo', features: { set: 'set-lite' } }), NOW)!.set, '法人向けセット（ライト）');
});

test('領収書：払った分だけ。はじめの月の 0 円と、開けないものは出さない', () => {
  assert.deepEqual(receiptsOf([bill(), bill({ id: 'in_0', amount_paid: 0 }), bill({ id: 'in_2', status: 'open' }), bill({ id: 'in_3', hosted_invoice_url: null })]), [{ id: 'in_1', at: '2027-01-01T01:00:00.000Z', amount: 6028, url: 'https://invoice.stripe.com/i/x' }]);
});

test('カードで申し込んだ契約だけ。アプリ・請求書の契約は、ここでは触らない', async () => {
  assert.equal(webSubId(row()), 'sub_1'); assert.equal(webSubId(row({ billing_source: null })), 'sub_1');
  for (const s of ['app_store', 'google_play', 'manual']) assert.equal(webSubId(row({ billing_source: s })), null, s);
  const a = api(sub()); assert.deepEqual(await readWebContract(a, CID, row({ billing_source: 'manual' })), { ok: true, contract: null }); assert.deepEqual(a.calls, []);
  const r = await changeWebContract(a, CID, row({ billing_source: 'app_store' }), 'end'); assert.equal(!r.ok && r.code, 'no_contract'); assert.deepEqual(a.calls, []);
});

test('解約：いまの期間の終わりで。6 か月のあいだは断る。もう済んでいれば、何もしない。やめるときは元に戻す', async () => {
  const a = api(sub(), [bill()]), r = await changeWebContract(a, CID, row(), 'end');
  assert.ok(r.ok && r.contract?.endsAt === '2027-02-01T00:00:00.000Z' && r.contract.receipts.length === 1); assert.deepEqual(a.calls[0], ['update', { cancel_at_period_end: true }]);
  a.calls.length = 0; assert.ok((await changeWebContract(a, CID, row(), 'end')).ok); assert.ok(!a.calls.some(([k]) => k === 'update'), '2 回目は、何もしない');
  const back = await changeWebContract(a, CID, row(), 'keep'); assert.ok(back.ok && back.contract?.endsAt === null); assert.deepEqual(a.calls.find(([k]) => k === 'update'), ['update', { cancel_at_period_end: false }]);
  const day = api(sub({ cancel_at: T('2027-03-01T00:00:00Z') })); await changeWebContract(day, CID, row(), 'keep'); assert.deepEqual(day.calls[0], ['update', { cancel_at: '' }], '日を決めた解約は、日を消す');
  const early = api(sub({ start_date: Math.floor(Date.now() / 1000) - 86_400 * 40 })), no = await changeWebContract(early, CID, row(), 'end');
  assert.ok(!no.ok && no.status === 409 && no.code === 'min_term' && /最低のご契約期間は、\d{4}年\d{1,2}月\d{1,2}日までです。/.test(no.error)); assert.deepEqual(early.calls, []);
});

test('ほかの会社の契約・Stripe が答えないとき：何も変えずに、わけを言う', async () => {
  const other = api(sub({ metadata: { cid: 'cmp_b' } })), r = await changeWebContract(other, CID, row(), 'end'); assert.ok(!r.ok && r.status === 503); assert.deepEqual(other.calls, []);
  const down = { ...api(sub()), subscriptions: { retrieve: async () => { throw new Error('x'); }, update: async () => { throw new Error('x'); } } }; const d = await readWebContract(down, CID, row()); assert.ok(!d.ok && d.status === 503);
  const bills = { ...api(sub()), invoices: { list: async () => { throw new Error('x'); } } }; const b = await readWebContract(bills, CID, row()); assert.ok(b.ok && b.contract?.receipts.length === 0, '領収書だけ読めないときも、様子は出す');
});

test('メール：手続きが済んだ・取りやめたときに 1 通だけ。ほかの変わり目では送らない', async () => {
  const db = { from: (t: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: t === 'profiles' ? { email: 'owner@example.com' } : { billing_sub: 'u1' }, error: null }) }) }) }) }, sent: Array<[string, string, string]> = [];
  const send = async (to: string, m: { subject: string; text: string }, key: string) => { sent.push([to, m.subject, key]); return true; };
  assert.equal(await sendEnding(db, sub({ cancel_at_period_end: true }), { cancel_at_period_end: false }, 'evt_1', send), 'sent');
  assert.equal(await sendEnding(db, sub(), { cancel_at_period_end: true, cancel_at: 1 }, 'evt_2', send), 'sent');
  for (const [s, was] of [[sub({ cancel_at_period_end: true }), { cancel_at: null, cancel_at_period_end: true }], [sub(), { status: 'past_due' }], [sub(), undefined], [sub({ status: 'canceled', cancel_at_period_end: true }), { cancel_at_period_end: false }], [sub({ metadata: {}, cancel_at_period_end: true }), { cancel_at_period_end: false }]] as Array<[Stripe.Subscription, Partial<Stripe.Subscription> | undefined]>) assert.equal(await sendEnding(db, s, was, 'evt_3', send), 'skip');
  assert.deepEqual(sent, [['owner@example.com', '【LARU HP】解約のお手続きを受け付けました', 'laruhp-company-ending-evt_1'], ['owner@example.com', '【LARU HP】解約を取りやめました', 'laruhp-company-ending-evt_2']]);
  const m = endingMail({ name: 'LARU HP（HP + Bot Standard）', end: '2027年2月1日', next: null, set: false }).text; assert.match(m, /2027年2月1日まで、これまでどおり使えます。そのあとのお支払いはありません。/); assert.match(m, /サイトの中身と、届いた問い合わせは残ります/); assert.doesNotMatch(m, /電話の受付/);
  assert.match(endingMail({ name: '法人向けセット（ライト）', end: '2027年2月1日', next: null, set: true }).text, /電話の受付・チャット・記事も、同じ日に止まります/);
});

test('会社を消したときの、満了の日の解約の予約では、メールを送らない（もう使えないため）', async () => {
  const db = (rows: unknown[] | null, error: unknown = null) => ({ from: (t: string) => { assert.equal(t, 'laruhp_deleted_companies'); return { select: () => ({ eq: (_c: string, cid: string) => { assert.equal(cid, CID); return { limit: async () => ({ data: rows, error }) }; } }) }; } }) as unknown as Parameters<typeof isGoneCompany>[0];
  assert.deepEqual([await isGoneCompany(db([{ cid: CID }]), CID), await isGoneCompany(db([]), CID), await isGoneCompany(db(null, { message: 'x' }), CID)], [true, false, false]);
  assert.match(readFileSync(path.join(import.meta.dirname, '../lib/hp-account/stripe-company.ts'), 'utf8'), /r\.ok && !\(await isGoneCompany\(deps\.db as unknown as SupabaseClient, cid\)\)\) await sendEnding\(/);
});

test('アプリの「ご契約」：解約は、できるときだけ。確かめてから。買う・お支払いの画面へは、つながない', () => {
  const v = (o = {}) => contractBlocks({ plan: 'hp-bot', set: null, status: 'active', every: 'month', until: '2027-02-01T00:00:00.000Z', endsAt: null, cancelableFrom: null, receipts: [], ...o }), all = (o = {}) => JSON.stringify(v(o));
  const end = v().find((b) => b.type === 'buttons'); assert.ok(end?.type === 'buttons' && end.items[0].style === 'danger' && typeof end.items[0].confirm === 'object' && /2027年2月1日まで/.test(end.items[0].confirm.text) && /サイトの中身と、届いた問い合わせは残ります/.test(end.items[0].confirm.text));
  assert.ok(!v({ cancelableFrom: '2027-06-01T00:00:00.000Z' }).some((b) => b.type === 'buttons')); assert.match(all({ cancelableFrom: '2027-06-01T00:00:00.000Z' }), /最低のご契約期間は、2027年6月1日までです/);
  assert.ok(!v({ endsAt: '2027-02-01T00:00:00.000Z' }).some((b) => b.type === 'buttons')); assert.match(all({ endsAt: '2027-02-01T00:00:00.000Z' }), /解約をやめて、続けて使う/); assert.doesNotMatch(all({ endsAt: '2027-02-01T00:00:00.000Z' }), /次の更新日/);
  assert.match(all({ receipts: [{ id: 'in_1', at: '2027-01-01T01:00:00.000Z', amount: 6028, url: 'https://invoice.stripe.com/i/x' }] }), /6,028円/); assert.match(all({ status: 'past_due' }), /お支払いの確認ができていません/); assert.match(JSON.stringify(contractBlocks(null)), /ご契約はありません/);
  for (const o of [{}, { status: 'past_due' }, { set: '法人向けセット（ライト）' }]) assert.doesNotMatch(all(o), /checkout|billing\.stripe|\/laruHP\/(plans|set)/);
});

test('口は、会社の管理者だけ（会社の契約のほかの口と同じ門）。画面から呼ばれている', () => {
  const read = (f: string) => readFileSync(path.join(import.meta.dirname, '..', f), 'utf8'), src = read('lib/hp-account/stripe-company.ts'), fn = src.slice(src.indexOf('export async function laruContract'), src.indexOf('/* ── Webhook'));
  assert.match(fn, /await companyGuard\(req\)/); assert.match(src, /siteAdminRefusal\(ctx\.scope\) \?\? \(req\.method === 'GET' \? null : companyChangedRefusal\(req, ctx\.scope\)\)/, '書くときは、画面を開いたときの会社かも確かめる'); assert.match(read('components/home/PlanCard.tsx'), /<ContractBox endsAt=\{endsAt\} cancelFrom=\{cancelFrom\} \/>/); assert.match(read('lib/app-screens/internal-api.ts'), /\/api\/account\/contract/);
});
