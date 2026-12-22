import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assembleCompanies, operatorStats, type OperatorRaw } from '../lib/hp-account/operator.ts';

// 運営の画面の LARU アカウントの形（会社ごと。lib/hp-account/operator.ts）。2026-12-17
const NOW = Date.parse('2026-12-17T12:00:00Z');
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const raw: OperatorRaw = {
  plans: [
    { cid: 'cmp_paid', plan: 'hp-bot-seo', subscription_status: 'active', billing_source: 'stripe', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', contract_starts_at: day(40), contract_ends_at: day(-140), is_suspended: false, created_at: day(40) },
    { cid: 'cmp_app', plan: 'hp', subscription_status: 'active', billing_source: 'app_store', stripe_customer_id: null, stripe_subscription_id: null, contract_starts_at: day(5), contract_ends_at: null, is_suspended: false, created_at: day(5) },
    { cid: 'cmp_late', plan: 'agency', subscription_status: 'past_due', billing_source: 'stripe', stripe_customer_id: 'cus_3', stripe_subscription_id: 'sub_3', contract_starts_at: day(90), contract_ends_at: null, is_suspended: true, created_at: day(90) },
  ],
  sites: [
    { id: 's1', company_public_id: 'cmp_paid', name: 'さくら珈琲', published: true, created_at: day(30), updated_at: day(1) },
    { id: 's2', company_public_id: 'cmp_free', name: '無料の店', published: false, created_at: day(3), updated_at: day(2) },
  ],
  profiles: [
    { email: 'a@example.com', larubot_company_public_id: 'cmp_paid', last_login_at: day(1) },
    { email: 'b@example.com', larubot_company_public_id: 'cmp_paid', last_login_at: day(0.5) },
    { email: 'c@example.com', larubot_company_public_id: 'cmp_app', last_login_at: day(20) },
  ],
  notes: [{ cid: 'cmp_paid', notes: '請求の相談あり' }],
  deleted: ['cmp_gone'],
  recentContactSites: ['s1'],
};

test('会社ごとにまとめる：契約・サイト・HP を使った人（新しい順）・メモ。並びは有料の会社 → 最近動いた順', () => {
  const cs = assembleCompanies(raw, NOW);
  assert.deepEqual(cs.map((c) => c.cid), ['cmp_paid', 'cmp_app', 'cmp_free', 'cmp_late']);
  const paid = cs[0];
  assert.deepEqual([paid.plan, paid.status, paid.billing, paid.stripeCustomer, paid.hasStripeSubscription], ['hp-bot-seo', 'active', 'stripe', 'cus_1', true]);
  assert.deepEqual(paid.sites, { total: 1, published: 1, names: ['さくら珈琲'] });
  assert.deepEqual(paid.members.map((m) => m.email), ['b@example.com', 'a@example.com']);
  assert.equal(paid.notes, '請求の相談あり');
  assert.equal(paid.churnRisk, 0, '公開・最近の動き・問い合わせあり');
  const app = cs.find((c) => c.cid === 'cmp_app')!;
  assert.equal(app.churnRisk, 70, '契約中なのに、サイトが無い・公開していない・問い合わせが無い（契約は 5 日前なので「動きが無い」には入れない）');
  assert.equal(cs.find((c) => c.cid === 'cmp_late')!.suspended, true);
  assert.equal(cs.find((c) => c.cid === 'cmp_free')!.plan, null, '契約の行が無い会社（サイトだけ）も並ぶ');
});

test('数：有料の会社（active・trialing の HP のプラン）・支払いの遅れ・請求のしかた・プランごと・解約のおそれ', () => {
  const st = operatorStats(assembleCompanies(raw, NOW));
  assert.deepEqual([st.companies, st.paid, st.pastDue, st.suspended, st.sites, st.published, st.churnRisk], [4, 2, 1, 1, 2, 1, 1]);
  assert.deepEqual(st.byBilling, { stripe: 1, app_store: 1, google_play: 0, manual: 0 });
  assert.equal(st.planBreakdown['hp-bot-seo'], 1);
  assert.equal(st.planBreakdown.hp, 1);
  assert.equal(st.planBreakdown.agency, 0, '支払いの遅れは数えない');
});

test('運営の API：LARU アカウントの形は会社ごとの口へ。変えられるのはメモだけ（契約・停止は Stripe・ストア・larubot で）', () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('app/api/admin/users/route.ts'), /accountModeOrInvalid\(\) === 'larubot'\) return laruCompanies\(req\)/);
  assert.match(read('app/api/admin/stats/route.ts'), /accountModeOrInvalid\(\) === 'larubot'\) return laruStats\(req\)/);
  const patch = read('app/api/admin/users/[id]/route.ts');
  assert.match(patch, /Object\.keys\(body\)\.length !== 1 \|\| typeof body\.admin_notes !== 'string'/);
  const op = read('lib/hp-account/operator.ts');
  assert.match(op, /if \(await isAdminRequest\(req\)\)[\s\S]*isAdminEmail\(c\.ctx\.user\.email\)/);
});
