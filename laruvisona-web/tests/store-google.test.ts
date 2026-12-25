import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acknowledgeGoogleSubscription, confirmGoogleSubscription, getGoogleSubscription, googleSnapshot, googleState, parseRtdn, verifyRtdnPush, RTDN_REVOKED,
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

test('Google Play：確認（acknowledge）が、知らせの口とアプリからの口で重なっても通る。確認がまだのまま断られたら、失敗にする', async () => {
  // 2026-12-26 のテスト購入で起きた：両方の口が「確認がまだ」と読んだあと、片方が先に確認 → もう片方の確認を Google が断る
  const make = (acks: Array<() => Response>, states: string[]) => {
    const calls: string[] = [];
    let a = 0, r = 0;
    const cfg: GoogleConfig = {
      packageName: 'jp.laruvisona.laru',
      accessToken: async () => 'ya29.test',
      fetchImpl: (async (url: string, init: RequestInit = {}) => {
        const ack = url.endsWith(':acknowledge');
        calls.push(`${init.method || 'GET'} ${ack ? 'acknowledge' : 'read'}`);
        if (ack) return acks[Math.min(a++, acks.length - 1)]();
        return Response.json(sub({ acknowledgementState: states[Math.min(r++, states.length - 1)] }));
      }) as unknown as typeof fetch,
    };
    return { cfg, calls };
  };
  const ok = () => new Response('', { status: 200 });
  const refuse = (status: number) => () => Response.json({ error: { code: status } }, { status });
  const DONE = 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED', PENDING = 'ACKNOWLEDGEMENT_STATE_PENDING';
  const quiet = { waitMs: 0 };

  const plain = make([ok], [DONE]);
  assert.equal(await confirmGoogleSubscription(plain.cfg, 'bot_starter', TOKEN, quiet), 'acknowledged');
  assert.deepEqual(plain.calls, ['POST acknowledge'], '通ったときは、読み直さない');

  // 断られても、読み直して確認ずみならよい（Google が何番で断っても。404・410 も：call() が google_purchase_not_found にする）
  for (const status of [400, 404, 409, 410, 500]) {
    const raced = make([refuse(status)], [DONE]);
    assert.equal(await confirmGoogleSubscription(raced.cfg, 'bot_starter', TOKEN, quiet), 'already', `${status}：断られても、確認ずみならよい`);
    assert.deepEqual(raced.calls, ['POST acknowledge', 'GET read']);
  }

  // 確認がまだ：あとで通る見込みのある断り（409・429・5xx）は、もう 1 回だけ試す
  for (const status of [409, 429, 503]) {
    const second = make([refuse(status), ok], [PENDING]);
    assert.equal(await confirmGoogleSubscription(second.cfg, 'bot_starter', TOKEN, quiet), 'acknowledged', `${status}：2 回目で通る`);
    assert.deepEqual(second.calls, ['POST acknowledge', 'GET read', 'POST acknowledge']);
  }
  // 2 回目が断られても、そのあいだに相手の口が確認していれば、よい
  const late = make([refuse(409), refuse(409)], [PENDING, DONE]);
  assert.equal(await confirmGoogleSubscription(late.cfg, 'bot_starter', TOKEN, quiet), 'already');
  assert.deepEqual(late.calls, ['POST acknowledge', 'GET read', 'POST acknowledge', 'GET read']);
  // 2 回とも断られ、確認がまだ：失敗（3 回目は試さない）
  const never = make([refuse(503)], [PENDING]);
  await assert.rejects(confirmGoogleSubscription(never.cfg, 'bot_starter', TOKEN, quiet), /google_api_503/);
  assert.deepEqual(never.calls, ['POST acknowledge', 'GET read', 'POST acknowledge', 'GET read']);

  // 確認がまだで、やり直しても変わらない断り（400 など）：すぐ失敗（アプリ・Pub/Sub が、あとでやり直す）
  const invalid = make([refuse(400)], [PENDING]);
  await assert.rejects(confirmGoogleSubscription(invalid.cfg, 'bot_starter', TOKEN, quiet), /google_api_400/);
  assert.deepEqual(invalid.calls, ['POST acknowledge', 'GET read']);

  // 読み直しもできないとき：確認できたとは言わない（元の断りを返す。やり直さない）
  let n = 0;
  const down: GoogleConfig = {
    packageName: 'jp.laruvisona.laru', accessToken: async () => 'ya29.test',
    fetchImpl: (async () => { n += 1; return new Response('', { status: 503 }); }) as unknown as typeof fetch,
  };
  await assert.rejects(confirmGoogleSubscription(down, 'bot_starter', TOKEN, quiet), /google_api_503/);
  assert.equal(n, 2);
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
