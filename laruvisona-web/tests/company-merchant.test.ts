import test from 'node:test';
import assert from 'node:assert/strict';
import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { companyMerchant } from '../lib/hp-account/company-merchant.ts';
import { forgetPayments, type HpServerClient, type PaymentsState } from '../lib/laru-auth/hp-server-client.ts';
import { commitShopCheckout } from '../lib/shop-webhook.ts';
import { cartMetadata } from '../lib/shop-order.ts';

// LARU アカウントの形のショップの入金先：会社の口座（larubot が持つ）。2026-12-17
const clientOf = (p: Omit<PaymentsState, 'cid'>, calls: string[] = []) => ({
  payments: async (cid: string) => { calls.push(cid); return { cid, ...p }; },
}) as unknown as HpServerClient;

test('売れるのは、larubot の状態が ready・charges_enabled・アカウントの ID があるときだけ', async () => {
  const cases: Array<[Omit<PaymentsState, 'cid'>, boolean, boolean]> = [
    [{ state: 'ready', account: 'acct_1AbC', chargesEnabled: true, canContinue: false }, true, true],
    [{ state: 'ready', account: 'acct_1AbC', chargesEnabled: false, canContinue: true }, false, true],
    [{ state: 'pending', account: 'acct_1AbC', chargesEnabled: false, canContinue: true }, false, true],
    [{ state: 'restricted', account: 'acct_1AbC', chargesEnabled: true, canContinue: true }, false, true],
    [{ state: 'none', account: null, chargesEnabled: false, canContinue: false }, false, false],
    [{ state: 'ready', account: 'not-an-account', chargesEnabled: true, canContinue: false }, false, true],
  ];
  for (const [p, ready, connected] of cases) {
    forgetPayments('cmp_x');
    const m = await companyMerchant('cmp_x', { client: clientOf(p) });
    assert.deepEqual([m.ready, m.connected], [ready, connected], JSON.stringify(p));
    if (p.account === 'not-an-account') assert.equal(m.accountId, null, 'アカウントの ID の形でない値は使わない');
  }
  forgetPayments('cmp_x');
  await assert.rejects(companyMerchant('cmp_x', { client: null }), /payments_not_configured/);
});

test('控え：ふだんは控え（larubot へは 1 回）。fresh なら、控えを使わずに聞く', async () => {
  const calls: string[] = [];
  const client = clientOf({ state: 'ready', account: 'acct_9', chargesEnabled: true, canContinue: false }, calls);
  forgetPayments('cmp_y');
  await companyMerchant('cmp_y', { client });
  await companyMerchant('cmp_y', { client });
  assert.equal(calls.length, 1);
  await companyMerchant('cmp_y', { client, fresh: true });
  assert.equal(calls.length, 2);
});

const session = {
  id: 'cs_shop_9', mode: 'payment', payment_status: 'paid', amount_total: 1200,
  currency: 'jpy', livemode: false, payment_intent: 'pi_shop_9', customer_details: { name: '購入者', email: 'buyer@example.invalid' },
  metadata: { kind: 'shop', laru_site_id: 'site-9', ...cartMetadata([{ id: 'p-9', q: 1 }]) },
} as unknown as Stripe.Checkout.Session;

function laruFixture() {
  const tables: string[] = [];
  const selects: string[] = [];
  const rpcCalls: string[] = [];
  const db = {
    from(table: string) {
      tables.push(table);
      if (table === 'sites') return { select(cols: string) { selects.push(cols); return { eq() { return { single: async () => ({ data: { name: '店', company_public_id: 'cmp_shop', settings_json: {} }, error: null }) }; } }; } };
      if (table === 'hp_orders') return { update() { return { eq() { return this; }, select: async () => ({ data: [{ id: 'order-9' }], error: null }) }; } };
      throw new Error(`unexpected table: ${table}`);
    },
    async rpc(name: string) { rpcCalls.push(name); return { data: { created: true, status: 'paid', id: 'order-9' }, error: null }; },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: '' } } }) } },
  } as unknown as SupabaseClient;
  const stripe = { checkout: { sessions: { listLineItems: async () => ({ has_more: false, data: [{ description: '品', quantity: 1, amount_total: 1200 }] }) } } } as unknown as Stripe;
  return { db, stripe, tables, selects, rpcCalls };
}

test('LARU アカウントの形の注文の確定：イベントの口座が、サイトの会社の口座と同じときだけ（人ごとの口座の表は見ない）', async () => {
  const asked: string[] = [];
  const merchant = async (cid: string) => { asked.push(cid); return { accountId: 'acct_shop', state: 'ready' as const, connected: true, ready: true }; };
  const ok = laruFixture();
  const r = await commitShopCheckout(session, 'acct_shop', ok.db, ok.stripe, { mode: 'larubot', merchant });
  assert.equal(r.id, 'order-9');
  assert.deepEqual(asked, ['cmp_shop']);
  assert.match(ok.selects[0], /company_public_id/);
  assert.ok(!ok.tables.includes('hp_payment_accounts'));
  assert.deepEqual(ok.rpcCalls, ['laruhp_shop_commit_order']);

  const other = laruFixture();
  await assert.rejects(commitShopCheckout(session, 'acct_someone_else', other.db, other.stripe, { mode: 'larubot', merchant }), /shop_account/);
  assert.equal(other.rpcCalls.length, 0, 'ほかの口座のイベントでは、注文を作らない');
  const none = laruFixture();
  await assert.rejects(commitShopCheckout(session, null, none.db, none.stripe, { mode: 'larubot', merchant }), /shop_account/);
  // 支払いのあとに口座が止まっても（ready でなくても）、注文は残す
  const stopped = laruFixture();
  const r2 = await commitShopCheckout(session, 'acct_shop', stopped.db, stopped.stripe, { mode: 'larubot', merchant: async () => ({ accountId: 'acct_shop', state: 'restricted', connected: true, ready: false }) });
  assert.equal(r2.id, 'order-9');
});
