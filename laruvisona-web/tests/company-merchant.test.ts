import test from 'node:test';
import assert from 'node:assert/strict';
import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { companyMerchant, markCompanyMerchant, syncCompanyMerchant } from '../lib/hp-account/company-merchant.ts';
import { clearPaymentsBack, paymentsBackCookie, paymentsBackPath } from '../lib/hp-account/payments-back.ts';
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

/* ── 予約の事前決済（2026-12-17）：同じ会社の口座。DB の関数が見る控え hp_company_payment_accounts を今の状態にする ── */
const BOOKING_ENV = ['HP_BOOKING_PREPAY_ENABLED', 'STRIPE_SECRET_KEY', 'STRIPE_CONNECT_WEBHOOK_SECRET'] as const;
async function withBookingEnv(on: boolean, fn: () => Promise<void>) {
  const before = BOOKING_ENV.map((k) => process.env[k]);
  if (on) { process.env.HP_BOOKING_PREPAY_ENABLED = '1'; process.env.STRIPE_SECRET_KEY = 'sk_test_booking'; process.env.STRIPE_CONNECT_WEBHOOK_SECRET = 'whsec_booking'; }
  else delete process.env.HP_BOOKING_PREPAY_ENABLED;
  try { await fn(); } finally { BOOKING_ENV.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; }); }
}
function mirrorDb() {
  const rows: Array<Record<string, unknown>> = [];
  const updates: Array<{ row: Record<string, unknown>; account: string }> = [];
  const db = {
    from(table: string) {
      assert.equal(table, 'hp_company_payment_accounts');
      return {
        upsert: async (row: Record<string, unknown>, o: { onConflict: string }) => { assert.equal(o.onConflict, 'company_public_id'); rows.push(row); return { error: null }; },
        update(row: Record<string, unknown>) { return { eq: async (col: string, v: string) => { assert.equal(col, 'account_id'); updates.push({ row, account: v }); return { error: null }; } }; },
      };
    },
  } as unknown as SupabaseClient;
  return { db, rows, updates };
}
const stripeOf = (a: { charges_enabled?: boolean; payouts_enabled?: boolean } | 'fail', asked: string[] = []) =>
  ({ accounts: { retrieve: async (id: string) => { asked.push(id); if (a === 'fail') throw new Error('stripe_down'); return { id, ...a }; } } }) as unknown as Stripe;
const flags = (r: Record<string, unknown> | undefined) => r && { cid: r.company_public_id, account: r.account_id, live: r.livemode, charges: r.charges_enabled, payouts: r.payouts_enabled };

test('予約の事前決済の入金先：会社の口座が ready で、Stripe で決済も入金もできるときだけ ready。控えも書く', async () => {
  await withBookingEnv(true, async () => {
    const ok = mirrorDb();
    forgetPayments('cmp_b1');
    const asked: string[] = [];
    const m = await syncCompanyMerchant(ok.db, 'cmp_b1', { client: clientOf({ state: 'ready', account: 'acct_b1', chargesEnabled: true, canContinue: false }), stripe: stripeOf({ charges_enabled: true, payouts_enabled: true }, asked) });
    assert.deepEqual(m, { available: true, connected: true, ready: true });
    assert.deepEqual(asked, ['acct_b1']);
    assert.deepEqual(flags(ok.rows[0]), { cid: 'cmp_b1', account: 'acct_b1', live: false, charges: true, payouts: true });

    // 入金ができない（本人確認の途中など）→ ready でない。控えも「入金できない」
    const noPayout = mirrorDb();
    forgetPayments('cmp_b2');
    const m2 = await syncCompanyMerchant(noPayout.db, 'cmp_b2', { client: clientOf({ state: 'ready', account: 'acct_b2', chargesEnabled: true, canContinue: false }), stripe: stripeOf({ charges_enabled: true, payouts_enabled: false }) });
    assert.deepEqual(m2, { available: true, connected: true, ready: false });
    assert.deepEqual(flags(noPayout.rows[0]), { cid: 'cmp_b2', account: 'acct_b2', live: false, charges: true, payouts: false });

    // larubot が ready でない（restricted）→ Stripe で決済・入金ができても ready でない
    const restricted = mirrorDb();
    forgetPayments('cmp_b3');
    const m3 = await syncCompanyMerchant(restricted.db, 'cmp_b3', { client: clientOf({ state: 'restricted', account: 'acct_b3', chargesEnabled: true, canContinue: true }), stripe: stripeOf({ charges_enabled: true, payouts_enabled: true }) });
    assert.equal(m3.ready, false);

    // つないでいない → 控えは口座なし（DB の関数は事前決済を断る）
    const none = mirrorDb();
    forgetPayments('cmp_b4');
    const m4 = await syncCompanyMerchant(none.db, 'cmp_b4', { client: clientOf({ state: 'none', account: null, chargesEnabled: false, canContinue: false }), stripe: stripeOf('fail') });
    assert.deepEqual(m4, { available: true, connected: false, ready: false });
    assert.deepEqual(flags(none.rows[0]), { cid: 'cmp_b4', account: null, live: null, charges: false, payouts: false });

    // Stripe が答えない → ready でない。控えは書き換えない（一時の失敗で、今の受付を止めない）
    const down = mirrorDb();
    forgetPayments('cmp_b5');
    const m5 = await syncCompanyMerchant(down.db, 'cmp_b5', { client: clientOf({ state: 'ready', account: 'acct_b5', chargesEnabled: true, canContinue: false }), stripe: stripeOf('fail') });
    assert.deepEqual(m5, { available: true, connected: true, ready: false });
    assert.equal(down.rows.length, 0);
  });
});

test('予約の事前決済の入金先：事前決済を有効にしていない環境では、larubot にも Stripe にも聞かず、控えも書かない', async () => {
  await withBookingEnv(false, async () => {
    const off = mirrorDb();
    const calls: string[] = [];
    const asked: string[] = [];
    forgetPayments('cmp_b6');
    const m = await syncCompanyMerchant(off.db, 'cmp_b6', { client: clientOf({ state: 'ready', account: 'acct_b6', chargesEnabled: true, canContinue: false }, calls), stripe: stripeOf({ charges_enabled: true, payouts_enabled: true }, asked) });
    assert.deepEqual(m, { available: false, connected: false, ready: false });
    assert.deepEqual([calls.length, asked.length, off.rows.length], [0, 0, 0]);
  });
});

test('Stripe の Webhook（account.updated）：その口座の控えの「決済・入金ができるか」を書き換える', async () => {
  const t = mirrorDb();
  assert.equal(await markCompanyMerchant(t.db, { accountId: 'acct_b7', charges_enabled: true, payouts_enabled: false }), true);
  assert.deepEqual(t.updates.map((u) => [u.account, u.row.charges_enabled, u.row.payouts_enabled]), [['acct_b7', true, false]]);
  // 表がまだ無い（本番の DB に 90 の 15 を当てる前）→ 書き換えるものは無い。ほかの失敗は失敗（Stripe に送り直させる）
  const failing = (code: string) => ({ from: () => ({ update: () => ({ eq: async () => ({ error: { code, message: 'x' } }) }) }) }) as unknown as SupabaseClient;
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal(await markCompanyMerchant(failing('PGRST205'), { accountId: 'acct_b8', charges_enabled: true, payouts_enabled: true }), true);
    assert.equal(await markCompanyMerchant(failing('42P01'), { accountId: 'acct_b8', charges_enabled: true, payouts_enabled: true }), true);
    assert.equal(await markCompanyMerchant(failing('PGRST301'), { accountId: 'acct_b8', charges_enabled: true, payouts_enabled: true }), false);
  } finally { console.warn = warn; }
});

test('口座の登録から戻る先：予約の画面から出かけた印があれば予約の画面、無ければショップ。印は戻り口のパスだけ・1 時間', () => {
  assert.equal(paymentsBackPath(null), '/laruHP/shop?connect=returned');
  assert.equal(paymentsBackPath('a=1; laru_pay_back=booking; b=2'), '/laruHP/booking/schedule?connect=returned');
  assert.equal(paymentsBackPath('laru_pay_back=https://evil.example'), '/laruHP/shop?connect=returned', '知らない値はショップ');
  assert.equal(paymentsBackPath('laru_pay_back=__proto__'), '/laruHP/shop?connect=returned');
  const c = paymentsBackCookie('booking');
  assert.match(c, /^laru_pay_back=booking; Path=\/api\/laru\/payments\/return; Max-Age=3600; HttpOnly; SameSite=Lax/);
  assert.match(clearPaymentsBack(), /^laru_pay_back=; Path=\/api\/laru\/payments\/return; Max-Age=0;/);
});
