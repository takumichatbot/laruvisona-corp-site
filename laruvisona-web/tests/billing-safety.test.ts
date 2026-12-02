import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { billingAppOrigin } from '../lib/billing-url.ts';

const checkout = readFileSync(new URL('../app/api/stripe/checkout/route.ts', import.meta.url), 'utf8');
const upgrade = readFileSync(new URL('../app/api/stripe/upgrade/route.ts', import.meta.url), 'utf8');
const portal = readFileSync(new URL('../app/api/stripe/portal/route.ts', import.meta.url), 'utf8');
const deletion = readFileSync(new URL('../app/api/account/delete/route.ts', import.meta.url), 'utf8');
const adminUser = readFileSync(new URL('../app/api/admin/users/[id]/route.ts', import.meta.url), 'utf8');
const facts = readFileSync(new URL('../lib/laruhp-facts.ts', import.meta.url), 'utf8');
const plans = readFileSync(new URL('../app/laruHP/plans/page.tsx', import.meta.url), 'utf8');
const terms = readFileSync(new URL('../app/laruHP/terms/page.tsx', import.meta.url), 'utf8');
const tokusho = readFileSync(new URL('../app/laruHP/tokusho/page.tsx', import.meta.url), 'utf8');

test('Stripeの戻り先はリクエストOriginではなく固定したアプリoriginを使う', () => {
  const before = process.env.NEXT_PUBLIC_APP_URL;
  process.env.NEXT_PUBLIC_APP_URL = 'javascript:alert(1)';
  assert.equal(billingAppOrigin(), 'https://laruvisona.jp');
  if (before === undefined) delete process.env.NEXT_PUBLIC_APP_URL; else process.env.NEXT_PUBLIC_APP_URL = before;
  assert.match(checkout, /const origin = billingAppOrigin\(\)/);
  assert.match(portal, /billingAppOrigin\(\)/);
  assert.doesNotMatch(checkout + portal, /headers\.get\('origin'\)/);
});

test('既存契約を読めないとき新しいCheckoutへ進まない', () => {
  const profileGuard = checkout.indexOf('if (profileError || !profile)');
  const customerCreate = checkout.indexOf('stripe.customers.create');
  assert.ok(profileGuard > 0 && profileGuard < customerCreate, 'プロフィールを読めない場合はStripe顧客作成前に止める');
  assert.match(checkout, /二重請求になり得る/);
  assert.match(checkout, /現在の契約を確認できませんでした/);
  assert.doesNotMatch(checkout, /falling back to new checkout/);
  assert.match(checkout, /stripe\.subscriptions\.list\(/);
  assert.match(checkout, /live\.id !== profile\?\.stripe_subscription_id/);
  // 2026-09-17: 鍵は注文の中身から作るようにした（固定の鍵は24時間で詰まる）。
  // 詳しくは tests/stripe-checkout-key.test.ts。二度押しで2つ作らない仕組みは残す。
  assert.match(checkout, /idempotencyKey: checkoutKey\(user\.id, sessionParams\)/);
  assert.match(checkout, /laruhp-checkout-\$\{userId\}/);
});

test('プラン変更もプロフィール障害を契約なしへ変換せずStripe操作前に止める', () => {
  const profileGuard = upgrade.indexOf('if (profileError)');
  const stripeLookup = upgrade.indexOf('stripe.subscriptions.retrieve');
  assert.ok(profileGuard > 0 && profileGuard < stripeLookup, 'プロフィール障害をStripe照会前に止める');
  assert.match(upgrade, /現在の契約を確認できませんでした/);
  assert.match(upgrade, /status: 503/);
});

test('Stripe変更後のプロフィール更新と新規顧客紐付けは更新1件を確認する', () => {
  assert.match(checkout, /saved\.data\?\.length !== 1/);
  assert.match(checkout, /linked\.data\?\.length !== 1/);
  assert.match(checkout, /idempotencyKey: `laruhp-customer-/);
  assert.match(upgrade, /saved\.data\?\.length !== 1/);
});

test('すべてのプラン変更経路が同じ共有枠と専用Lite価格を使う', () => {
  assert.match(checkout, /claimPublicRate\(createServiceClient\(\), 'plan-billing', user\.id, 1, 60\)/);
  assert.match(upgrade, /claimPublicRate\(createServiceClient\(\), 'plan-billing', user\.id, 1, 60\)/);
  assert.match(upgrade, /readContactBody\(req, 10_000\)/);
  assert.match(checkout, /lite: process\.env\.STRIPE_LITE_PRICE_ID/);
  assert.match(upgrade, /lite: process\.env\.STRIPE_LITE_PRICE_ID/);
  assert.match(adminUser, /lite: process\.env\.STRIPE_LITE_PRICE_ID/);
  assert.doesNotMatch(adminUser, /lite: process\.env\.STRIPE_BUNDLE_BOT_PRICE_ID/);
});

test('プラン変更と管理解約はStripe顧客の一致と冪等キーを確認する', () => {
  assert.match(upgrade, /customerId !== profile\.stripe_customer_id/);
  assert.match(upgrade, /idempotencyKey: `laruhp-upgrade-/);
  assert.match(adminUser, /customerId !== expectedCustomer/);
  assert.match(adminUser, /idempotencyKey: `laruhp-admin-upgrade-/);
  assert.match(adminUser, /customerId !== profileResult\.data\.stripe_customer_id/);
  assert.match(adminUser, /idempotencyKey: `laruhp-admin-cancel-/);
});

// 2026-12-02 に方針を変えた（案 a）：契約中でも削除できる。消す前に Stripe へ解約を予約し、請求は満了まで続ける。
// 以前は「有効な Stripe 契約を残したまま削除できない」（409 active_subscription）だった。
test('契約中のアカウント削除は、何かを消す前に Stripe へ解約を予約する（予約できなければ止める）', () => {
  const billing = readFileSync(new URL('../lib/account-deletion-billing.ts', import.meta.url), 'utf8');
  assert.match(billing, /subscriptions\.list\(\{ customer: profile\.stripe_customer_id, status: 'all'/);
  assert.match(billing, /subscriptions\.retrieve\(/);
  assert.match(billing, /cancel_at: plan\.endsAt/);
  assert.match(billing, /cancel_at_period_end: true/);
  // 読めなければ何も始めない・予約できなければ何も消さない（順番：読む → 記録 → 予約 → サイト → 写真 → 利用者）
  const order = ['readSubscriptionsForDeletion(', 'startDeletion(', 'scheduleBillingEnd(', 'removeUserSites(', 'removeUserImages(', 'deleteUser('].map((k) => deletion.indexOf(k));
  assert.ok(order.every((i) => i > 0), `順番の確認に要る呼び出しが見つからない ${order}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, '読む → 記録 → 予約 → サイト → 写真 → 利用者 の順でない');
  assert.match(deletion, /billing_not_scheduled/);
  assert.doesNotMatch(deletion, /from\('profiles'\)\.delete/);
  assert.match(deletion, /deleted\.error/);
});

test('Checkoutへ渡すサイトは本人所有を必須にする', () => {
  assert.match(checkout, /UUID\.test\(siteId\)/);
  assert.match(checkout, /\.eq\('id', siteId\)\.eq\('user_id', user\.id\)/);
  assert.match(checkout, /site_id: ownedSiteId/);
  assert.match(checkout, /siteId: ownedSiteId \|\| undefined/);
});

test('最低契約期間中も解約を開放せず支払方法だけ更新できる', () => {
  assert.match(portal, /payment_method_update/);
  assert.match(portal, /paymentMethodOnly \? 'payment_method' : 'manage'/);
  assert.doesNotMatch(portal, /error: 'minimum_contract'/);
});

test('管理者操作もStripe失敗時にDBだけプラン変更・解約済みにしない', () => {
  const planStart = adminUser.indexOf('// プラン変更');
  const cancelStart = adminUser.indexOf('// 強制解約');
  const regularStart = adminUser.indexOf('// 通常の更新');
  const planSection = adminUser.slice(planStart, cancelStart);
  const cancelSection = adminUser.slice(cancelStart, regularStart);

  assert.match(planSection, /Stripeのプラン変更を確定できませんでした/);
  assert.ok(planSection.indexOf('stripe.subscriptions.update') < planSection.indexOf(".update({ plan: body.plan })"));
  assert.match(planSection, /\.eq\('stripe_subscription_id', subscriptionId\)[\s\S]*?\.select\('id'\)/);
  assert.match(planSection, /saved\.error \|\| saved\.data\?\.length !== 1/);

  assert.match(cancelSection, /Stripeの解約を確定できませんでした/);
  assert.ok(cancelSection.indexOf('stripe.subscriptions.cancel') < cancelSection.indexOf("subscription_status: 'canceled'"));
  assert.match(cancelSection, /\.eq\('stripe_subscription_id', subscriptionId\)\.select\('id'\)/);
  assert.match(cancelSection, /canceled\.error \|\| canceled\.data\?\.length !== 1/);
});

test('初月無料を申込画面とStripe Checkoutで同じ条件に保つ', () => {
  const guard = checkout.indexOf('if (!isAnnual && !couponId)');
  const create = checkout.indexOf('stripe.checkout.sessions.create');
  assert.ok(guard > 0 && guard < create, 'クーポン未設定の月払いをCheckout前に止める');
  assert.match(checkout, /STRIPE_FIRST_MONTH_COUPON_ID/);
  assert.match(checkout, /discounts: \[\{ coupon: couponId \}\]/);
  assert.match(facts, /firstMonthFree: '月払いは初月無料/);
  assert.match(plans, /annual \? '年払い' : '初月無料'/);
  assert.match(terms, /PLANS, TERMS/);
  assert.match(tokusho, /PLANS, TERMS/);
  assert.doesNotMatch(tokusho, /ご契約開始時に初月分を決済/);
});
