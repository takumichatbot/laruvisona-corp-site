import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { autoRenewOf, knownAutoRenew, liveSubscriptions, retryableNow, unsentSubscriptions } from '../lib/store/gateway';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('送り直しの相手：あとで通る見込みのある理由で、出来事から 1 日のあいだだけ', () => {
  const at = Date.parse('2026-12-22T05:00:00Z');
  const row = (send_error: string | null, hoursAgo = 0) => ({ send_error, event_at: new Date(at - hoursAgo * 3600_000).toISOString() });
  assert.equal(retryableNow(row('server_error'), at), true);
  assert.equal(retryableNow(row('fetch failed', 23), at), true);
  assert.equal(retryableNow(row('fetch failed', 24), at), false, '1 日を過ぎたら、毎日の読み直しに任せる');
  assert.equal(retryableNow(row(null), at), false, '渡せているもの');
  // 送り直しても変わらない理由は、5 分ごとには送らない（毎日の読み直しでは見る）
  for (const e of ['sandbox_not_allowed', 'company_gone', 'web_active', 'store_active']) assert.equal(retryableNow(row(e), at), false, e);
});

test('自動更新の印：更新の情報が無い取引（アプリから届いた取引だけ）では、同じ期間の控えの印を残す', async () => {
  const end = '2027-01-22T05:00:00.000Z';
  const snap = (autoRenew: boolean | null, state: 'active' | 'expired' = 'active', periodEnd: string | null = end) => ({ autoRenew, state, periodEnd });
  const row = (auto_renew: boolean, period_end: string | null = '2027-01-22T05:00:00+00:00') => ({ auto_renew, period_end });
  assert.equal(knownAutoRenew(snap(false), row(true)), false, 'ストアの答えがあれば、それが正');
  assert.equal(knownAutoRenew(snap(true), row(false)), true);
  assert.equal(knownAutoRenew(snap(null), row(false)), false, '止めた印を、あとから届いた取引（購入の復元）で消さない');
  assert.equal(knownAutoRenew(snap(null), row(true)), true, '入っているものを「止まっている」にしない');
  assert.equal(knownAutoRenew(snap(null), null), true, '買った直後');
  assert.equal(knownAutoRenew(snap(null), row(false, '2026-12-22T05:00:00+00:00')), true, '新しい期間が始まった（更新・買い直し）');
  assert.equal(knownAutoRenew(snap(null, 'expired'), null), false, '終わった取引');
  const db = (data: unknown, error: unknown = null) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error }) }) }) }) });
  assert.equal(await autoRenewOf(db({ auto_renew: false }), 'x'), false);
  assert.equal(await autoRenewOf(db(null), 'x'), null, '控えが無い');
  assert.equal(await autoRenewOf(db({ auto_renew: true }, { message: 'x' }), 'x'), null, '読めない');
  assert.equal(await autoRenewOf(db({ auto_renew: true }), null), null, 'ストアの契約ではない');
});

test('毎日の読み直しは、使える定期購入と、渡せていない定期購入の両方（重なりは 1 回）', async () => {
  const rows = [
    { store_ref: 'a', state: 'active', send_error: null }, { store_ref: 'b', state: 'active', send_error: 'server_error' },
    { store_ref: 'c', state: 'expired', send_error: 'server_error' }, { store_ref: 'd', state: 'expired', send_error: null },
  ];
  const db = { from: () => ({ select: () => ({
    in: (_c: string, v: string[]) => ({ limit: async () => ({ data: rows.filter((r) => v.includes(r.state)), error: null }) }),
    not: () => ({ limit: async () => ({ data: rows.filter((r) => r.send_error), error: null }) }),
  }) }) };
  assert.deepEqual((await liveSubscriptions(db)).map((r) => r.store_ref).sort(), ['a', 'b', 'c']);
  assert.deepEqual((await unsentSubscriptions(db)).map((r) => r.store_ref), ['b', 'c']);
  const broken = { from: () => ({ select: () => ({ not: () => ({ limit: async () => ({ data: null, error: { code: 'x' } }) }), in: () => ({ limit: async () => ({ data: null, error: { code: 'x' } }) }) }) }) };
  await assert.rejects(unsentSubscriptions(broken), /store_db/);
  await assert.rejects(liveSubscriptions(broken), /store_db/);
});

test('server.js：渡せなかった購入は 5 分ごと・取りこぼしの守りは 1 日 1 回。起動のあとの 1 回は、見るだけ', () => {
  const s = read('server.js');
  assert.match(s, /\/api\/cron\/store-reconcile\?unsent=1/);
  assert.match(s, /setInterval\(retryStorePurchases, 5 \* 60000\)/);
  assert.match(s, /NIGHTLY = \['\/api\/cron\/laru-companies', '\/api\/cron\/store-reconcile', '\/api\/cron\/subscription-sync', '\/api\/cron\/company-sites', '\/api\/cron\/instagram-tokens', '\/api\/cron\/affiliate-check', '\/api\/cron\/referral', '\/api\/cron\/tidy-events', '\/api\/cron\/customers', '\/api\/cron\/booking-pages', MAIL_SETUP\]/);
  assert.match(s, /for \(const p of NIGHTLY\) await adminCron\(p\)/);
  assert.match(s, /adminCron\('\/api\/cron\/laru-companies\?dry=1'\)/);
  assert.match(s, /adminCron\('\/api\/cron\/subscription-sync', \{ dryRun: true \}\)/);
  // 毎日の処理の置き場が、すべてどこかから呼ばれている（呼び手の無い処理を残さない）
  for (const p of ['booking-payments', 'booking-reminders', 'booking-notifications', 'shop-notifications', 'hp-entitlement-retry', 'publish-scheduled', 'laru-companies', 'store-reconcile', 'subscription-sync', 'company-sites', 'mail-setup', 'tidy-events', 'customers']) {
    assert.ok(s.includes(`/api/cron/${p}`), p);
  }
});

test('laru-companies：見るだけ（dry）では消さない・消す前に、もう一度 larubot に確かめる', () => {
  const s = read('app/api/cron/laru-companies/route.ts');
  assert.ok(s.indexOf('if (dry) return') > 0 && s.indexOf('if (dry) return') < s.indexOf("rpc('laruhp_security_event'"), '消す処理より前で返す');
  assert.match(s, /const again = new Set\(await client\.companiesGone\(gone\)\)/);
});
