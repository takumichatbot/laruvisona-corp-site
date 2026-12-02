import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateBillingEnd, planBillingEnd, readSubscriptionsForDeletion, scheduleBillingEnd,
  type StripeForDeletion, type SubscriptionForDeletion,
} from '../lib/account-deletion-billing';
import { billingNoteAfterDeletion, billingNoteBeforeDeletion, jaDate } from '../lib/account-deletion-copy';
import { minimumTermEndsAt } from '../lib/billing-portal-mode';

/*
  契約中のアカウント削除（2026-12-02 の方針 a：データはすぐ消す・請求は満了まで・満了の日に自動で解約）の部品。
  通し（実サーバー・Stripe の替え玉・webhook）は tests/http/account-deletion-billing-check.ts（隔離環境）。
*/

const sec = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);
const NOW = new Date('2027-03-10T00:00:00Z');
const sub = (over: Partial<SubscriptionForDeletion>): SubscriptionForDeletion => ({ id: 'sub_1', status: 'active', ...over });
const minEndSec = (startIso: string) => Math.floor(minimumTermEndsAt(startIso)!.getTime() / 1000);

test('終わった契約は何もしない・まだ支払いの済んでいない契約はすぐ解約する', () => {
  assert.deepEqual(planBillingEnd(sub({ status: 'canceled' }), null, NOW), { action: 'none' });
  assert.deepEqual(planBillingEnd(sub({ status: 'incomplete_expired' }), null, NOW), { action: 'none' });
  assert.deepEqual(planBillingEnd(sub({ status: 'incomplete' }), null, NOW), { action: 'cancel_now' });
  assert.deepEqual(planBillingEnd(sub({ status: 'paused' }), null, NOW), { action: 'cancel_now' });
});

test('最低利用期間の途中：最低利用期間の終わりに解約（cancel_at）。past_due も同じ', () => {
  const start = '2027-01-15T03:00:00Z';
  const s = sub({ start_date: sec(start), items: { data: [{ current_period_end: sec('2027-04-15T03:00:00Z') }] } });
  assert.deepEqual(planBillingEnd(s, null, NOW), { action: 'cancel_at', endsAt: minEndSec(start) });
  assert.deepEqual(planBillingEnd({ ...s, status: 'past_due' }, null, NOW), { action: 'cancel_at', endsAt: minEndSec(start) });
  // 契約の開始が Stripe に無ければ、プロフィールの控え（contract_starts_at）から数える
  assert.deepEqual(planBillingEnd(sub({ items: s.items }), start, NOW), { action: 'cancel_at', endsAt: minEndSec(start) });
});

test('最低利用期間のあと・年払い：今の請求期間の終わりに解約（cancel_at_period_end）。古い形の期間の終わりも読む', () => {
  const after = sub({ start_date: sec('2026-01-15T03:00:00Z'), items: { data: [{ current_period_end: sec('2027-03-15T03:00:00Z') }] } });
  assert.deepEqual(planBillingEnd(after, null, NOW), { action: 'cancel_at_period_end', endsAt: sec('2027-03-15T03:00:00Z'), reason: 'current_period' });
  const annual = sub({ start_date: sec('2027-01-15T03:00:00Z'), current_period_end: sec('2028-01-15T03:00:00Z') });
  assert.deepEqual(planBillingEnd(annual, null, NOW), { action: 'cancel_at_period_end', endsAt: sec('2028-01-15T03:00:00Z'), reason: 'current_period' });
});

test('お試し中は、最低利用期間に関わらず、お試しの終わりに解約（請求は起きない）', () => {
  const trial = sub({ status: 'trialing', start_date: sec('2027-03-01T00:00:00Z'), items: { data: [{ current_period_end: sec('2027-03-31T00:00:00Z') }] } });
  assert.deepEqual(planBillingEnd(trial, null, NOW), { action: 'cancel_at_period_end', endsAt: sec('2027-03-31T00:00:00Z'), reason: 'trial' });
});

test('すでに解約の予定がある契約は、予定を変えない（延ばしも縮めもしない）', () => {
  const start = '2027-01-15T03:00:00Z';
  assert.deepEqual(planBillingEnd(sub({ start_date: sec(start), cancel_at: sec('2027-04-15T03:00:00Z') }), null, NOW), { action: 'keep', endsAt: sec('2027-04-15T03:00:00Z') });
  assert.deepEqual(planBillingEnd(sub({ start_date: sec(start), cancel_at_period_end: true, items: { data: [{ current_period_end: sec('2027-04-15T03:00:00Z') }] } }), null, NOW),
    { action: 'keep', endsAt: sec('2027-04-15T03:00:00Z') });
});

/** Stripe の替え玉（呼ばれた操作を記録する） */
function fakeStripe(subs: SubscriptionForDeletion[], opts: { failUpdate?: boolean; failList?: boolean } = {}) {
  const calls: Array<[string, string, unknown?]> = [];
  const byId = new Map(subs.map((s) => [s.id, { ...s }]));
  const stripe: StripeForDeletion = {
    subscriptions: {
      async list(p) { calls.push(['list', p.customer]); if (opts.failList) throw Object.assign(new Error('down'), { statusCode: 500 }); return { data: [...byId.values()] }; },
      async retrieve(id) { calls.push(['retrieve', id]); const s = byId.get(id); if (!s) throw new Error('No such subscription'); return s; },
      async update(id, params) {
        calls.push(['update', id, params]);
        if (opts.failUpdate) throw Object.assign(new Error('down'), { statusCode: 500 });
        const s = byId.get(id)!; Object.assign(s, params); return s;
      },
      async cancel(id) { calls.push(['cancel', id]); const s = byId.get(id)!; s.status = 'canceled'; return s; },
    },
  };
  return { stripe, calls, byId };
}

test('読む：Stripe の ID が無ければ何も呼ばない。顧客があれば一覧（会員の課金は除く）、契約 ID だけなら 1 件。読めなければ ok: false', async () => {
  const none = fakeStripe([]);
  assert.deepEqual(await readSubscriptionsForDeletion(none.stripe, { stripe_customer_id: null, stripe_subscription_id: null }), { ok: true, subscriptions: [] });
  assert.deepEqual(none.calls, []);
  const f = fakeStripe([sub({ id: 'sub_plan' }), sub({ id: 'sub_member', metadata: { kind: 'member' } })]);
  const listed = await readSubscriptionsForDeletion(f.stripe, { stripe_customer_id: 'cus_1' });
  assert.ok(listed.ok && listed.subscriptions.map((s) => s.id).join() === 'sub_plan');
  const one = await readSubscriptionsForDeletion(f.stripe, { stripe_subscription_id: 'sub_plan' });
  assert.ok(one.ok && one.subscriptions[0].id === 'sub_plan');
  assert.deepEqual(f.calls.map((c) => c[0]), ['list', 'retrieve']);
  assert.deepEqual(await readSubscriptionsForDeletion(fakeStripe([], { failList: true }).stripe, { stripe_customer_id: 'cus_1' }), { ok: false });
});

test('予約：最低利用期間の終わりに cancel_at（日割りの指定は付けない）・未払いの契約はすぐ解約・終わった契約は触らない。2 回目は予約を変えない', async () => {
  const start = '2027-01-15T03:00:00Z';
  const subs = [
    sub({ id: 'sub_live', start_date: sec(start), items: { data: [{ current_period_end: sec('2027-04-15T03:00:00Z') }] } }),
    sub({ id: 'sub_old', status: 'canceled' }),
    sub({ id: 'sub_new', status: 'incomplete' }),
  ];
  const f = fakeStripe(subs);
  const first = await scheduleBillingEnd(f.stripe, subs, null, NOW);
  assert.deepEqual(first, { ok: true, endsAt: new Date(minEndSec(start) * 1000).toISOString(), reason: 'minimum_term', scheduled: ['sub_live'], canceledNow: ['sub_new'] });
  assert.deepEqual(f.calls, [['update', 'sub_live', { cancel_at: minEndSec(start) }], ['cancel', 'sub_new']]);
  // もう一度押した（続きから）：予約はそのまま・解約済みは触らない。日は同じ
  f.calls.length = 0;
  const again = await scheduleBillingEnd(f.stripe, [...f.byId.values()], null, NOW);
  assert.deepEqual(f.calls, []);
  assert.ok(first.ok && again.ok && again.endsAt === first.endsAt && again.reason === 'already_scheduled', JSON.stringify(again));
});

test('予約：今の期間の終わりで解約（期間の終わりが分からなければ、予約の応答から読む）。予約できなければ ok: false で、後の契約に進まない', async () => {
  const after = sub({ id: 'sub_a', start_date: sec('2026-01-15T03:00:00Z') });
  const f = fakeStripe([after]);
  f.stripe.subscriptions.update = async (id, params) => { f.calls.push(['update', id, params]); return { ...after, ...params, items: { data: [{ current_period_end: sec('2027-03-15T03:00:00Z') }] } }; };
  const r = await scheduleBillingEnd(f.stripe, [after], null, NOW);
  assert.deepEqual(r, { ok: true, endsAt: '2027-03-15T03:00:00.000Z', reason: 'current_period', scheduled: ['sub_a'], canceledNow: [] });
  assert.deepEqual(f.calls, [['update', 'sub_a', { cancel_at_period_end: true }]]);
  const failing = fakeStripe([after, sub({ id: 'sub_b', status: 'incomplete' })], { failUpdate: true });
  assert.deepEqual(await scheduleBillingEnd(failing.stripe, [...failing.byId.values()], null, NOW), { ok: false, code: 'billing_not_scheduled' });
  assert.deepEqual(failing.calls.map((c) => c[0]), ['update']);
});

test('予約：契約が無い・終わっている人は、請求が続かない（日も理由も null）', async () => {
  const f = fakeStripe([]);
  assert.deepEqual(await scheduleBillingEnd(f.stripe, [], null, NOW), { ok: true, endsAt: null, reason: null, scheduled: [], canceledNow: [] });
  assert.deepEqual(await scheduleBillingEnd(f.stripe, [sub({ status: 'canceled' })], null, NOW), { ok: true, endsAt: null, reason: null, scheduled: [], canceledNow: [] });
});

test('画面の見込み（Stripe に問い合わせない）：最低利用期間・今の期間・お試し・続かない', () => {
  const base = { stripe_customer_id: 'cus_1', subscription_status: 'active' };
  const start = '2027-01-15T03:00:00Z';
  assert.deepEqual(estimateBillingEnd({ ...base, contract_starts_at: start, contract_ends_at: '2027-04-15T03:00:00Z' }, NOW),
    { continues: true, endsAt: minimumTermEndsAt(start)!.toISOString(), reason: 'minimum_term' });
  assert.deepEqual(estimateBillingEnd({ ...base, contract_starts_at: '2026-01-15T03:00:00Z', contract_ends_at: '2027-03-15T03:00:00Z' }, NOW),
    { continues: true, endsAt: '2027-03-15T03:00:00.000Z', reason: 'current_period' });
  assert.deepEqual(estimateBillingEnd({ ...base, contract_starts_at: start, contract_ends_at: '2028-01-15T03:00:00Z' }, NOW),
    { continues: true, endsAt: '2028-01-15T03:00:00.000Z', reason: 'current_period' });   // 年払い
  assert.deepEqual(estimateBillingEnd({ ...base, subscription_status: 'trialing', contract_ends_at: '2027-03-31T00:00:00Z' }, NOW),
    { continues: true, endsAt: '2027-03-31T00:00:00.000Z', reason: 'trial' });
  for (const p of [null, { subscription_status: 'active' }, { ...base, subscription_status: 'canceled' }, { ...base, subscription_status: 'inactive' }]) {
    assert.deepEqual(estimateBillingEnd(p, NOW), { continues: false, endsAt: null, reason: null });
  }
});

test('画面の文：続かなければ出さない。理由ごとに、請求が続くか・いつ解約されるかを日付つきで言う', () => {
  const day = jaDate('2027-07-15T03:00:00Z');
  assert.equal(billingNoteBeforeDeletion(false, '2027-07-15T03:00:00Z', 'minimum_term'), null);
  assert.match(billingNoteBeforeDeletion(true, '2027-07-15T03:00:00Z', 'minimum_term')!, new RegExp(`最低利用期間の終わり（${day}）までの月額料金は、これまでどおり請求`));
  assert.match(billingNoteBeforeDeletion(true, '2027-03-15T03:00:00Z', 'current_period')!, /返金はありません。次回からの請求は止まり/);
  assert.match(billingNoteBeforeDeletion(true, '2027-03-31T00:00:00Z', 'trial')!, /料金は発生しません/);
  assert.match(billingNoteBeforeDeletion(true, null, 'minimum_term')!, /期間の終わり/);
  assert.equal(billingNoteAfterDeletion(null, null), '');
  assert.match(billingNoteAfterDeletion('2027-07-15T03:00:00Z', 'minimum_term'), new RegExp(`${day}に自動で解約されます。それまでの月額料金は`));
  assert.match(billingNoteAfterDeletion('2027-07-15T03:00:00Z', 'already_scheduled'), /予定どおり/);
});
