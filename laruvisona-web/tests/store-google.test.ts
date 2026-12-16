import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acknowledgeGoogleSubscription, getGoogleSubscription, googleSnapshot, googleState, parseRtdn, verifyRtdnPush, RTDN_REVOKED,
  type GoogleConfig, type SubscriptionPurchaseV2,
} from '../lib/store/google.ts';
import { companyPlanStatus, isUsable } from '../lib/store/snapshot.ts';

const NOW = Date.now();
const TOKEN = 'opaque-token.AO-J1Ox_test_0123456789';
const ACCOUNT = '3F0C8A52-1B2C-4D5E-8F90-0123456789AB';
const sub = (o: Partial<SubscriptionPurchaseV2> = {}, item: Record<string, unknown> = {}): SubscriptionPurchaseV2 => ({
  subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
  acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
  externalAccountIdentifiers: { obfuscatedExternalAccountId: ACCOUNT },
  testPurchase: {},
  lineItems: [{
    productId: 'hp_hp', expiryTime: new Date(NOW + 30 * 86400_000).toISOString(), autoRenewingPlan: { autoRenewEnabled: true },
    offerDetails: { basePlanId: 'monthly' }, offerPhase: { basePrice: {} }, ...item,
  }],
  ...o,
});

test('Google Play：Play Developer API から読み直し、確認（acknowledge）する。宛先と札の形', async () => {
  const calls: Array<{ url: string; method: string; auth: string | null }> = [];
  const cfg: GoogleConfig = {
    packageName: 'jp.laruvisona.laru',
    accessToken: async () => 'ya29.test',
    fetchImpl: (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method || 'GET', auth: new Headers(init.headers).get('authorization') });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) return Response.json(sub());
      if (url.endsWith(':acknowledge')) return new Response('', { status: 200 });
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch,
  };
  const s = googleSnapshot(await getGoogleSubscription(cfg, TOKEN), TOKEN, { at: NOW });
  assert.deepEqual(
    [s.store, s.productId, s.basePlanId, s.account, s.state, s.autoRenew, s.environment, s.needsAcknowledge],
    ['google', 'hp_hp', 'monthly', ACCOUNT.toLowerCase(), 'active', true, 'sandbox', true],
  );
  await acknowledgeGoogleSubscription(cfg, 'hp_hp', TOKEN);
  assert.equal(calls[0].url, `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/jp.laruvisona.laru/purchases/subscriptionsv2/tokens/${encodeURIComponent(TOKEN)}`);
  assert.equal(calls[1].method, 'POST');
  assert.ok(calls[1].url.endsWith(`/purchases/subscriptions/hp_hp/tokens/${encodeURIComponent(TOKEN)}:acknowledge`));
  assert.ok(calls.every((c) => c.auth === 'Bearer ya29.test'));
  await assert.rejects(getGoogleSubscription(cfg, 'bad token!'), /google_token_malformed/);
});

test('Google Play の状態：支払い済み・解約の予約・猶予・保留・期限切れ・返金・保留中の購入。お試しは作らないが、ストアが返してきたら読む', () => {
  const at = NOW;
  const item = (o: Record<string, unknown> = {}) => ({ productId: 'hp_hp', expiryTime: new Date(NOW + 1000).toISOString(), ...o });
  assert.equal(googleState(sub(), sub().lineItems![0], at), 'active');
  assert.equal(googleState(sub(), item({ offerDetails: { basePlanId: 'monthly', offerId: 'free-trial' }, offerPhase: { freeTrial: {} } }), at), 'trial');
  assert.equal(googleState(sub(), item(), at), 'active');
  assert.equal(googleState(sub({ subscriptionState: 'SUBSCRIPTION_STATE_CANCELED' }), item(), at), 'active', '解約の予約は期間の終わりまで');
  assert.equal(googleState(sub({ subscriptionState: 'SUBSCRIPTION_STATE_CANCELED' }), item({ expiryTime: new Date(NOW - 1).toISOString() }), at), 'expired');
  assert.equal(googleState(sub({ subscriptionState: 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' }), item(), at), 'grace');
  assert.equal(googleState(sub({ subscriptionState: 'SUBSCRIPTION_STATE_ON_HOLD' }), item(), at), 'billing_retry');
  assert.equal(googleState(sub({ subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' }), item(), at), 'expired');
  assert.equal(googleState(sub({ subscriptionState: 'SUBSCRIPTION_STATE_PENDING' }), item(), at), 'pending');
  assert.equal(googleState(sub(), item(), at, true), 'revoked');
  const changed = googleSnapshot(sub({ linkedPurchaseToken: 'old-token-0123456789' }), TOKEN, { at });
  assert.equal(changed.replaces, 'old-token-0123456789', 'プランの変更：前の購入');
  assert.deepEqual(['trial', 'active', 'grace', 'billing_retry', 'expired', 'revoked', 'pending'].map((s) => [isUsable(s as never), companyPlanStatus(s as never)]),
    [[true, 'trialing'], [true, 'active'], [true, 'active'], [false, 'past_due'], [false, 'canceled'], [false, 'canceled'], [false, 'inactive']]);
});

test('リアルタイム デベロッパー通知：Pub/Sub の push の本文と、送り手の確かめ', async () => {
  const push = (m: object) => ({ message: { data: Buffer.from(JSON.stringify(m)).toString('base64'), messageId: '1' }, subscription: 'projects/p/subscriptions/s' });
  const msg = parseRtdn(push({ version: '1.0', packageName: 'jp.laruvisona.laru', eventTimeMillis: String(NOW), subscriptionNotification: { version: '1.0', notificationType: RTDN_REVOKED, purchaseToken: TOKEN, subscriptionId: 'hp_hp' } }));
  assert.deepEqual(msg, { packageName: 'jp.laruvisona.laru', eventTimeMillis: NOW, purchaseToken: TOKEN, subscriptionId: 'hp_hp', notificationType: 12 });
  assert.deepEqual(parseRtdn(push({ version: '1.0', packageName: 'jp.laruvisona.laru', testNotification: { version: '1.0' } })), { test: true });
  assert.equal(parseRtdn(push({ version: '1.0', packageName: 'jp.laruvisona.laru', oneTimeProductNotification: {} })), null);
  assert.throws(() => parseRtdn({ message: {} }), /rtdn_malformed/);
  const cfg = { audience: 'https://laruvisona.jp/api/store/google/rtdn', serviceAccountEmail: 'rtdn@proj.iam.gserviceaccount.com',
    verify: async (t: string) => (t === 'good' ? { email: 'rtdn@proj.iam.gserviceaccount.com', email_verified: true } : t === 'other' ? { email: 'x@y', email_verified: true } : null) };
  await verifyRtdnPush(cfg, 'Bearer good');
  await assert.rejects(verifyRtdnPush(cfg, 'Bearer other'), /rtdn_unauthorized/);
  await assert.rejects(verifyRtdnPush(cfg, 'Bearer nope'), /rtdn_unauthorized/);
  await assert.rejects(verifyRtdnPush(cfg, null), /rtdn_unauthorized/);
});

test('札の無い購入（ストアの画面で買われた定期購入）は、開いている会社の管理者の会社へ付ける。札があるのに引けないもの・管理者でない人は付けない', async () => {
  const { claimAccount } = await import('../lib/store/gateway.ts');
  const admin = { cid: 'cmp_a', perm: 'admin' };
  assert.deepEqual(claimAccount(null, admin, 'sub-1'), { cid: 'cmp_a', sub: 'sub-1' });
  assert.deepEqual(claimAccount(undefined, admin, 'sub-1'), { cid: 'cmp_a', sub: 'sub-1' });
  assert.equal(claimAccount('', admin, 'sub-1')?.cid, 'cmp_a');
  assert.equal(claimAccount(ACCOUNT, admin, 'sub-1'), null, '札があるのに引けない購入');
  assert.equal(claimAccount(null, { cid: 'cmp_a', perm: 'member' }, 'sub-1'), null, '管理者でない');
  assert.equal(claimAccount(null, { cid: null, perm: 'admin' }, 'sub-1'), null, '会社を開いていない');
  assert.equal(claimAccount(null, admin, ''), null, '人が分からない');
});
