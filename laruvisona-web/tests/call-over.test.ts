import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { memDb, type MemRow } from './_mem-db.ts';
import { OVER_AUTO_MAX, billCallOver, overLine, overMail, type CallOver, type OverDeps } from '../lib/hp-account/call-over.ts';
import { forgetTaxRate } from '../lib/hp-account/stripe-tax.ts';
import { SET_OVER_YEN, SET_TERMS } from '../lib/set-plans.ts';

/* 法人向けセット：電話が、月の件数をこえた分の請求。2026-12-31（larubot の「Web の返事 23」の 2 章の⑥） */
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const E: CallOver = { cid: 'cmp_a', start: '2027-01-30', end: '2027-02-28', included: 130, used: 142, over: 12 };
const ROW: MemRow = { plan: 'hp-bot-seo', subscription_status: 'active', billing_source: 'stripe', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', billing_sub: 'u1', features: { ai: true, set: 'set-standard' } };
function world(row: MemRow | null, o: { interval?: 'month' | 'year'; status?: string; down?: boolean; had?: Array<Record<string, unknown>>; mailDown?: boolean } = {}) {
  forgetTaxRate();
  const t: Record<string, MemRow[]> = { laruhp_company_plans: row ? [{ cid: 'cmp_a', ...row }] : [], profiles: [{ id: 'u1', email: 'owner@example.com' }] };
  const items: Array<Record<string, unknown>> = [...(o.had ?? [])], invoices: Array<Record<string, unknown>> = [], mails: Array<{ to: string; subject: string; text: string; key: string }> = [], state = { down: !!o.down, mailDown: !!o.mailDown };
  const stripe = {
    invoiceItems: { list: async () => ({ data: items }), create: async (v: Record<string, unknown>, k: { idempotencyKey: string }) => { if (state.down) throw new Error('stripe down'); items.push({ ...v, key: k.idempotencyKey }); return v; } },
    invoices: { create: async (v: Record<string, unknown>, k: { idempotencyKey: string }) => { invoices.push({ ...v, key: k.idempotencyKey }); return v; } },
    subscriptions: { retrieve: async (id: string) => ({ id, status: o.status ?? 'active', items: { data: [{ current_period_end: Date.parse('2027-03-15T00:00:00Z') / 1000, price: { recurring: { interval: o.interval ?? 'month' } } }] } }) },
    taxRates: { list: async () => ({ data: [{ id: 'txr_1', metadata: { laru: 'laru-hp-consumption-tax' }, percentage: 10, inclusive: false }] }), create: async () => ({ id: 'txr_new' }) },
  };
  const mail = async (to: string, m: { subject: string; text: string }, key: string) => { if (state.mailDown) return false; mails.push({ to, subject: m.subject, text: m.text, key }); return true; };
  return { t, items, invoices, mails, state, deps: { db: memDb(t), stripe, mail, ops: 'ops@example.com' } as unknown as OverDeps, row: () => t.laruhp_company_plans[0] };
}

test('月払い：次のお支払いに 1 行だけ足す（税別 80円 × 件数・消費税）。お客さまへ、件数と額と時期をメールする', async () => {
  const w = world(ROW);
  assert.equal(await billCallOver(w.deps, E), 'billed');
  assert.deepEqual([w.items.length, w.invoices.length], [1, 0]); const i = w.items[0];
  assert.deepEqual([i.customer, i.subscription, i.amount, i.currency, i.tax_rates, i.metadata], ['cus_1', 'sub_1', 960, 'jpy', ['txr_1'], { laru_over: 'cmp_a:2027-01-30', cid: 'cmp_a' }]);
  assert.equal(i.description, '電話の受付：月の件数をこえた分（1/30〜2/28・12 件） × 80円'); assert.deepEqual(i.period, { start: Date.parse('2027-01-29T15:00:00Z') / 1000, end: Date.parse('2027-02-28T15:00:00Z') / 1000 });
  assert.deepEqual((w.row().features as MemRow).call_over, { '2027-01-30': 12 }); assert.equal((w.row().features as MemRow).set, 'set-standard', 'セットの印は残る');
  assert.equal(w.mails.length, 1); assert.equal(w.mails[0].to, 'owner@example.com'); for (const x of [/142 件（セットに入っている分は 130 件）/, /12 件 × 88円（税込）/, /1,056円（税込）/, /次のお支払い（3月15日）に足します/]) assert.match(w.mails[0].text, x);
  // 同じ知らせがもう一度来ても、足さない・送らない
  assert.equal(await billCallOver(w.deps, E), 'same'); assert.deepEqual([w.items.length, w.mails.length], [1, 1]);
});
test('こえていない（over: 0）は、何もしない', async () => {
  const w = world(ROW); assert.equal(await billCallOver(w.deps, { ...E, used: 100, over: 0 }), 'none'); assert.deepEqual([w.items.length, w.mails.length, (w.row().features as MemRow).call_over], [0, 0, undefined]);
});
test('年払い：次のお支払いは 1 年先なので、こえた分だけの請求を、すぐに出す', async () => {
  const w = world(ROW, { interval: 'year' });
  assert.equal(await billCallOver(w.deps, E), 'billed'); assert.equal(w.items.length, 1);
  assert.deepEqual([w.invoices.length, w.invoices[0].customer, w.invoices[0].subscription, w.invoices[0].auto_advance], [1, 'cus_1', 'sub_1', true]); assert.match(w.mails[0].text, /この分だけを、ご登録のカードで/);
});
test('Stripe に足したあとで控えに書けなかったとき：送り直しで、2 行にしない', async () => {
  const w = world(ROW, { had: [{ metadata: { laru_over: 'cmp_a:2027-01-30' }, invoice: null }] });
  assert.equal(await billCallOver(w.deps, E), 'billed'); assert.equal(w.items.length, 1); assert.deepEqual((w.row().features as MemRow).call_over, { '2027-01-30': 12 });
  // 年払いで、もう請求書に入っている行があれば、請求書も出し直さない
  const y = world(ROW, { interval: 'year', had: [{ metadata: { laru_over: 'cmp_a:2027-01-30' }, invoice: 'in_1' }] }); assert.equal(await billCallOver(y.deps, E), 'billed'); assert.equal(y.invoices.length, 0);
});
test('Stripe が答えない：控えに書かずに、送り直しを待つ', async () => {
  const w = world(ROW, { down: true }); assert.equal(await billCallOver(w.deps, E), 'retry'); assert.deepEqual([w.mails.length, (w.row().features as MemRow).call_over], [0, undefined]);
  w.state.down = false; assert.equal(await billCallOver(w.deps, E), 'billed');
});
test('自動で請求しない：請求書の契約・終わった契約・多すぎる件数・前と違う件数。運営へ、額まで書いて知らせる', async () => {
  const ask = async (row: MemRow | null, e: Partial<CallOver>, why: RegExp, o = {}) => {
    const w = world(row, o), r = await billCallOver(w.deps, { ...E, ...e }); assert.equal(r, 'ops', String(why)); assert.deepEqual([w.items.length, w.invoices.length, w.mails.length, w.mails[0].to], [0, 0, 1, 'ops@example.com']); assert.match(w.mails[0].text, why); return w;
  };
  const m = await ask({ ...ROW, billing_source: 'manual', stripe_customer_id: null, stripe_subscription_id: null }, {}, /次の請求書に足してください/); assert.match(m.mails[0].text, /1,056円（税込）・税別 960円/); assert.deepEqual((m.row().features as MemRow).call_over, { '2027-01-30': 12 });
  assert.equal(await billCallOver(m.deps, E), 'same', '運営へも 1 回だけ');
  await ask({ ...ROW, subscription_status: 'canceled' }, {}, /もう終わっています/); await ask(ROW, {}, /もう終わっています/, { status: 'canceled' }); await ask(null, {}, /もう終わっています/);
  await ask(ROW, { used: 130 + OVER_AUTO_MAX + 1, over: OVER_AUTO_MAX + 1 }, /多すぎる/); await ask({ ...ROW, features: { set: 'set-standard', call_over: { '2027-01-30': 5 } } }, {}, /前（5 件）と違う件数/);
  // 運営へのメールが送れないときは、控えに書かずに、送り直しを待つ
  const w = world({ ...ROW, billing_source: 'manual' }, { mailDown: true }); assert.equal(await billCallOver(w.deps, E), 'retry'); assert.equal((w.row().features as MemRow).call_over, undefined);
});
test('控えは、新しい 14 回分だけ残す。値段は、案内の文と同じ', async () => {
  const old = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`2026-${String(i % 12 + 1).padStart(2, '0')}-0${i < 12 ? 1 : 2}`, 1])), w = world({ ...ROW, features: { set: 'set-lite', call_over: old } });
  assert.equal(await billCallOver(w.deps, E), 'billed'); const k = Object.keys((w.row().features as MemRow).call_over as MemRow); assert.equal(k.length, 14); assert.ok(k.includes('2027-01-30') && !k.includes('2026-01-01'));
  assert.equal(SET_OVER_YEN, 80); assert.ok(SET_TERMS.some((x) => x.d.includes('1 件 88円（税込）'))); assert.match(overLine(E), /12 件/); assert.equal(overMail(E, 'n', 'w').subject, '【LARU】電話の受付が、月の件数を 12 件こえました');
  const route = read('app/api/laru/events/route.ts'); assert.match(route, /if \(event\.kind === 'call-overage'\) \{\s*const r = await billCallOver\(\{ db: pushDb, stripe, mail: viaResend, ops: SET_OPS \}, event\);/); assert.match(route, /if \(r === 'retry'\) return new Response\(null, \{ status: 503 \}\);/);
});
