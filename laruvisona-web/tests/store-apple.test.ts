import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { APPLE_ROOT_CA_G3_PEM, APPLE_ROOT_CA_G3_SHA256 } from '../lib/store/apple-root.ts';
import { appleSnapshot, appleState, verifyAppleNotification, verifyAppleTransaction, StoreVerificationError, type AppleConfig } from '../lib/store/apple.ts';
import { byAppleProductId, byGoogleProduct, byProductKey, consumableByAppleId, consumableByGoogleId, CONSUMABLES, productKey, STORE_CATALOG } from '../lib/store/catalog.ts';
import { makeTestChain } from './_store-test-chain.ts';

// 試験だけの証明書（試験のたびに作って捨てる。Apple のものではない）で、App Store と同じ形の署名を作る
const CHAIN = makeTestChain();
const NEEDS_CHAIN = { skip: CHAIN ? false : 'openssl が無いので、署名の試験は飛ばす' };
const der = (p: string) => new crypto.X509Certificate(p).raw.toString('base64');
const leafKey = CHAIN ? crypto.createPrivateKey(CHAIN.leafKey) : null;
const X5C = CHAIN ? [der(CHAIN.leaf), der(CHAIN.inter), der(CHAIN.root)] : [];
function jws(payload: object, x5c = X5C) {
  const h = Buffer.from(JSON.stringify({ alg: 'ES256', x5c })).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.sign('sha256', Buffer.from(`${h}.${p}`), { key: leafKey!, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${h}.${p}.${sig}`;
}
const cfg = (o: Partial<AppleConfig> = {}): AppleConfig => ({
  bundleId: 'jp.laruvisona.laru', appAppleId: 6700000001, roots: CHAIN ? [Buffer.from(CHAIN.root)] : [], onlineChecks: false, allowXcode: false, ...o,
});
const NOW = Date.now();
const TOKEN = '3f0c8a52-1b2c-4d5e-8f90-0123456789ab';
const tx = (o: Record<string, unknown> = {}) => ({
  transactionId: '2000000000000002', originalTransactionId: '2000000000000001', webOrderLineItemId: '2000000000000003',
  bundleId: 'jp.laruvisona.laru', productId: 'jp.laruvisona.laru.hp.hp.monthly', subscriptionGroupIdentifier: '21000001',
  purchaseDate: NOW - 1000, originalPurchaseDate: NOW - 1000, expiresDate: NOW + 30 * 86400_000, quantity: 1,
  type: 'Auto-Renewable Subscription', appAccountToken: TOKEN, inAppOwnershipType: 'PURCHASED', signedDate: NOW,
  environment: 'Sandbox', transactionReason: 'PURCHASE', storefront: 'JPN', storefrontId: '143462', currency: 'JPY', price: 2178000, ...o,
});
const renewal = (o: Record<string, unknown> = {}) => ({
  originalTransactionId: '2000000000000001', autoRenewProductId: 'jp.laruvisona.laru.hp.hp.monthly', productId: 'jp.laruvisona.laru.hp.hp.monthly',
  autoRenewStatus: 1, signedDate: NOW, environment: 'Sandbox', recentSubscriptionStartDate: NOW - 1000, renewalDate: NOW + 30 * 86400_000, ...o,
});

test('Apple のルート証明書：埋め込んだものは Apple Root CA - G3（指紋が合う）', () => {
  const c = new crypto.X509Certificate(APPLE_ROOT_CA_G3_PEM);
  assert.equal(c.fingerprint256.replaceAll(':', ''), APPLE_ROOT_CA_G3_SHA256);
  assert.match(c.subject, /CN=Apple Root CA - G3/);
});

test('商品の一覧：LARU HP 5・LARUbot 3・LARU SEO 4・LARU CALL 3 プラン・LARU CALL のオプション 3 の月払いだけ（年払い・半年払いは Web だけ。お試しなし）と、LARU CALL の追加の件数。ID から引ける', () => {
  assert.equal(STORE_CATALOG.length, 5 + 3 + 4 + 3 + 6);
  // 営業電話（AI）の 3 段（22・23 回目の返事）：larubot の商品 ID と同じ名前
  assert.deepEqual(['sales_call_lite', 'sales_call', 'sales_call_pro'].map((id) => byAppleProductId(`jp.laruvisona.laru.call_option.${id}.monthly`)?.larubotProduct),
    ['call_option.sales_call_lite.monthly', 'call_option.sales_call.monthly', 'call_option.sales_call_pro.monthly']);
  // LARU CALL のオプション（18 回目の 3 章・出荷 325）：larubot へは call_option.<オプション>.monthly
  const st = byAppleProductId('jp.laruvisona.laru.call_option.smart_transfer.monthly');
  assert.deepEqual([st?.owner, st?.plan, st?.larubotProduct, st?.googleProductId], ['larubot', 'smart_transfer', 'call_option.smart_transfer.monthly', 'call_option_smart_transfer']);
  assert.equal(byGoogleProduct('call_option_followcall', 'monthly')?.larubotProduct, 'call_option.followcall.monthly');
  assert.equal(byAppleProductId('jp.laruvisona.laru.call_option.ai_team.monthly')?.larubotProduct, 'call_option.ai_team.monthly');
  assert.equal(byAppleProductId('jp.laruvisona.laru.call.standard.monthly')?.larubotProduct, 'call.standard.monthly');
  assert.deepEqual(CONSUMABLES.map((c) => [c.larubotProduct, c.calls, c.googleProductId]), [['call.extra_10', 10, 'call_extra_10'], ['call.extra_50', 50, 'call_extra_50'], ['call.number_setup', 0, 'call_number_setup']]);
  assert.equal(consumableByAppleId('jp.laruvisona.laru.call.extra_50')?.calls, 50);
  assert.equal(consumableByGoogleId('call_extra_10')?.larubotProduct, 'call.extra_10');
  assert.ok(STORE_CATALOG.every((c) => c.period === 'monthly' && c.googleBasePlanId === 'monthly'), 'アプリで売るのは月払いだけ');
  const m = byAppleProductId('jp.laruvisona.laru.hp.hp_bot_seo.monthly');
  assert.deepEqual([m?.plan, m?.period, m?.owner, m?.larubotProduct], ['hp-bot-seo', 'monthly', 'hp', null]);
  assert.equal(byAppleProductId('jp.laruvisona.laru.hp.agency.annual'), null, '年払いは Web だけ');
  // 有料プランにお試しは付けない（無料プランが代わり）。商品の形にお試しの欄を戻さない
  assert.ok(STORE_CATALOG.every((c) => !('trialMonths' in c)));
  // larubot へは <サービス>.<プラン>.<払い方> の名前で送る（14 回目の 2 章）。Google は商品と基本プランから読み替える
  const cloud = byAppleProductId('jp.laruvisona.laru.bot.laru_cloud.monthly');
  assert.deepEqual([cloud?.owner, cloud?.larubotProduct, cloud?.googleProductId], ['larubot', 'bot.laru_cloud.monthly', 'bot_laru_cloud']);
  assert.equal(byGoogleProduct('bot_starter', 'monthly')?.larubotProduct, 'bot.starter.monthly');
  assert.equal(byGoogleProduct('bot_starter', 'annual'), null, '年払いの基本プランは作らない');
  assert.equal(byGoogleProduct('seo_premium', 'monthly')?.larubotProduct, 'seo.premium.monthly');
  assert.equal(byProductKey(productKey({ service: 'hp', plan: 'lite', period: 'monthly' }))?.googleProductId, 'hp_lite');
  assert.equal(new Set(STORE_CATALOG.map((c) => c.appleProductId)).size, STORE_CATALOG.length, 'App Store の ID が重なっている');
  assert.ok(STORE_CATALOG.every((c) => /^[a-z0-9_.]+$/.test(c.googleProductId) && /^[A-Za-z0-9_.]+$/.test(c.appleProductId)), 'ストアの ID に使えない文字');
});

test('StoreKit 2 の取引（Sandbox）：署名を確かめ、支払い済みの期間・自動更新・札を読む', NEEDS_CHAIN, async () => {
  const r = await verifyAppleTransaction(cfg(), jws(tx()), jws(renewal()));
  const s = appleSnapshot(r.tx, r.renewal, { at: NOW });
  assert.deepEqual(
    [s.store, s.storeRef, s.productId, s.account, s.state, s.autoRenew, s.environment],
    ['apple', '2000000000000001', 'jp.laruvisona.laru.hp.hp.monthly', TOKEN, 'active', true, 'sandbox'],
  );
  assert.equal(s.eventAt, new Date(NOW).toISOString());
  assert.equal(s.periodEnd, new Date(NOW + 30 * 86400_000).toISOString());
});

test('StoreKit 2 の取引：別の App・書き換え・別の根・本番の ID なし・Xcode の取引・更新の情報の取り違えは受けない', NEEDS_CHAIN, async () => {
  await assert.rejects(verifyAppleTransaction(cfg(), jws(tx({ bundleId: 'com.example.other' }))), StoreVerificationError);
  const good = jws(tx());
  const [h, , s] = good.split('.');
  const forged = `${h}.${Buffer.from(JSON.stringify(tx({ expiresDate: NOW + 3650 * 86400_000 }))).toString('base64url')}.${s}`;
  await assert.rejects(verifyAppleTransaction(cfg(), forged), StoreVerificationError, '書き換え');
  await assert.rejects(verifyAppleTransaction(cfg({ roots: [Buffer.from(APPLE_ROOT_CA_G3_PEM)] }), good), StoreVerificationError, '本物の Apple の根では、試験の署名は通らない');
  await assert.rejects(verifyAppleTransaction(cfg({ appAppleId: null }), jws(tx({ environment: 'Production' }))), /apple_not_configured/);
  await assert.rejects(verifyAppleTransaction(cfg(), jws(tx({ environment: 'Xcode' }))), /apple_environment_not_allowed/);
  await assert.rejects(verifyAppleTransaction(cfg(), good, jws(renewal({ originalTransactionId: '999' }))), /apple_renewal_mismatch/);
  const x = await verifyAppleTransaction(cfg({ allowXcode: true }), jws(tx({ environment: 'Xcode' }), ['bad']));
  assert.equal(appleSnapshot(x.tx, null, { at: NOW }).environment, 'xcode', '隔離環境だけ：Xcode の StoreKit テストの取引');
});

test('状態：支払い済み・解約の予約・猶予・請求のやり直し・期限切れ・返金。お試しは作らないが、ストアが返してきたら読む', () => {
  const t = (o: Record<string, unknown>) => tx(o) as never;
  const r = (o: Record<string, unknown>) => renewal(o) as never;
  assert.equal(appleState(t({}), null, NOW), 'active');
  assert.equal(appleState(t({ offerType: 1, offerDiscountType: 'FREE_TRIAL' }), null, NOW), 'trial');
  const cancelled = appleSnapshot(t({}), r({ autoRenewStatus: 0 }), { at: NOW });
  assert.deepEqual([cancelled.state, cancelled.autoRenew], ['active', false], '解約の予約は、期間の終わりまで active');
  const expired = { expiresDate: NOW - 1000 };
  assert.equal(appleState(t(expired), r({ gracePeriodExpiresDate: NOW + 86400_000, isInBillingRetryPeriod: true }), NOW), 'grace');
  assert.equal(appleSnapshot(t(expired), r({ gracePeriodExpiresDate: NOW + 86400_000 }), { at: NOW }).periodEnd, new Date(NOW + 86400_000).toISOString(), '猶予の終わり');
  assert.equal(appleState(t(expired), r({ isInBillingRetryPeriod: true }), NOW), 'billing_retry');
  assert.equal(appleState(t(expired), r({}), NOW), 'expired');
  assert.equal(appleState(t({ revocationDate: NOW - 10, revocationReason: 0 }), null, NOW), 'revoked');
});

test('App Store Server Notifications V2：通知の署名と、中の取引・更新の情報を確かめる。本番は App の ID も合わせる', NEEDS_CHAIN, async () => {
  const note = (environment: string, appAppleId?: number) => jws({
    notificationType: 'DID_CHANGE_RENEWAL_STATUS', subtype: 'AUTO_RENEW_DISABLED', notificationUUID: crypto.randomUUID(), version: '2.0', signedDate: NOW + 5,
    data: { bundleId: 'jp.laruvisona.laru', bundleVersion: '1', environment, ...(appAppleId ? { appAppleId } : {}),
      signedTransactionInfo: jws(tx({ environment })), signedRenewalInfo: jws(renewal({ environment, autoRenewStatus: 0 })), status: 1 },
  });
  const r = await verifyAppleNotification(cfg(), note('Sandbox'));
  assert.equal(r.notification.notificationType, 'DID_CHANGE_RENEWAL_STATUS');
  const s = appleSnapshot(r.tx!, r.renewal, { at: NOW, eventAt: r.notification.signedDate });
  assert.deepEqual([s.state, s.autoRenew, s.eventAt], ['active', false, new Date(NOW + 5).toISOString()]);
  assert.equal((await verifyAppleNotification(cfg(), note('Production', 6700000001))).tx?.environment, 'Production');
  await assert.rejects(verifyAppleNotification(cfg(), note('Production', 6700000002)), StoreVerificationError, '別の App の通知');
});
