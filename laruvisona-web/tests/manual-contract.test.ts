import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { memDb, type MemRow } from './_mem-db.ts';
import { endManual, jstToday, manualMail, startManual, sweepManual } from '../lib/hp-account/manual-contract.ts';
import { resendContracts, tellLarubot } from '../lib/hp-account/contract-notice.ts';
import { applyStorePlan } from '../lib/hp-account/plan.ts';
import { mailSetStart } from '../lib/hp-account/set-mail.ts';

/* 請求書（銀行振込）の契約と、larubot へ届かなかった知らせの送り直し。2026-12-30 */
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = new Date('2027-01-10T03:00:00Z');
function world(row: MemRow | null, o: { down?: boolean } = {}) {
  const t: Record<string, MemRow[]> = { laruhp_company_plans: row ? [{ cid: 'cmp_a', ...row }] : [], profiles: [{ id: 'u1', larubot_company_public_id: 'cmp_a' }], sites: [] };
  const sent: Array<Record<string, unknown>> = [], mails: Array<[string, string]> = [], state = { down: !!o.down };
  const deps = { db: memDb(t), larubot: { entitlement: async (u: Record<string, unknown>) => { if (state.down) throw new Error('down'); sent.push(u); return {}; } }, mail: async (m: { subject: string }, key: string) => { mails.push([m.subject, key]); return true; } } as unknown as Parameters<typeof startManual>[0];
  return { t, sent, mails, state, deps, row: () => t.laruhp_company_plans[0] };
}

test('入れる：決めた日の終わり（日本時間）まで使える。セットは、控えの印と、larubot への名前で', async () => {
  const w = world(null);
  assert.deepEqual(await startManual(w.deps, { cid: 'cmp_a', plan: 'set-standard', until: '2028-01-09' }, NOW), { ok: true, name: '法人向けセット（スタンダード）', until: '2028-01-09', sent: true });
  const r = w.row();
  assert.deepEqual([r.plan, r.subscription_status, r.billing_source, r.contract_ends_at], ['hp-bot-seo', 'active', 'manual', '2028-01-09T15:00:00.000Z']);
  assert.deepEqual(r.features, { ai: true, builder: true, publish: true, set: 'set-standard', invoice_until: '2028-01-09' }); assert.deepEqual([w.sent[0].plan, w.sent[0].state], ['set-standard', 'active']);
  // 延ばす：はじめの日は残る。プランも替えられる（セットの印は消える）
  const start = r.contract_starts_at; assert.equal((await startManual(w.deps, { cid: 'cmp_a', plan: 'hp-bot', until: '2029-01-09' }, new Date('2027-12-20T00:00:00Z'))).ok, true);
  assert.deepEqual([w.row().plan, w.row().contract_starts_at, w.row().features], ['hp-bot', start, { ai: true, builder: true, publish: true, invoice_until: '2029-01-09' }]);
});
test('入れない：カードやアプリで使っている会社・クライアントの会社・知らない会社・おかしい日付', async () => {
  const no = async (row: MemRow | null, q: Partial<{ cid: string; plan: string; until: string }>, status: number) => { const w = world(row), r = await startManual(w.deps, { cid: 'cmp_a', plan: 'set-lite', until: '2028-01-09', ...q }, NOW); assert.equal(r.ok ? 200 : r.status, status, JSON.stringify(r)); assert.equal(w.sent.length, 0); };
  await no({ plan: 'hp', subscription_status: 'active', billing_source: 'stripe' }, {}, 409); await no({ plan: 'hp', subscription_status: 'active', billing_source: 'app_store' }, {}, 409);
  await no({ features: { client_of: 'cmp_z' } }, {}, 409); await no(null, { cid: 'cmp_typo' }, 404);
  for (const until of ['2027-01-09', '2027-02-30', 'x', '2031-01-01']) await no(null, { until }, 400);
  await no(null, { plan: 'free' }, 400); assert.equal(jstToday(new Date('2027-01-09T15:00:00Z')), '2027-01-10');
  // 前のカードの契約が終わっていれば、入れられる
  assert.equal((await startManual(world({ plan: 'hp', subscription_status: 'canceled', billing_source: 'stripe' }).deps, { cid: 'cmp_a', plan: 'set-lite', until: '2027-01-10' }, NOW)).ok, true);
});
test('毎晩の見回り：最後の日の次の日に止める。30 日前に 1 回だけ知らせる。印の無い手動の契約には触らない', async () => {
  const w = world({ plan: 'hp-bot-seo', subscription_status: 'active', billing_source: 'manual', features: { ai: true, set: 'set-pro', invoice_until: '2027-02-05' } });
  w.t.laruhp_company_plans.push({ cid: 'cmp_old', plan: 'hp', subscription_status: 'active', billing_source: 'manual', contract_ends_at: '2026-01-01T00:00:00Z', features: {} });
  assert.deepEqual(await sweepManual(w.deps, true, NOW), { ok: true, checked: 1, ended: 0, told: 1, failed: 0 }); assert.equal(w.mails.length, 0, '試しでは、送らない・書かない');
  assert.deepEqual(await sweepManual(w.deps, false, new Date('2027-01-05T00:00:00Z')), { ok: true, checked: 1, ended: 0, told: 0, failed: 0 }, '31 日前には、まだ知らせない');
  assert.equal(((await sweepManual(w.deps, false, NOW)) as { told: number }).told, 1); assert.equal(((await sweepManual(w.deps, false, NOW)) as { told: number }).told, 0, '2 度は知らせない');
  assert.deepEqual(w.mails, [['【LARU】請求書の契約が、2027年2月5日で終わります', 'laru-manual-soon-cmp_a-2027-02-05']]);
  assert.equal(((await sweepManual(w.deps, false, new Date('2027-02-05T14:00:00Z'))) as { ended: number }).ended, 0, '最後の日は、まだ使える');
  assert.equal(((await sweepManual(w.deps, false, new Date('2027-02-05T19:00:00Z'))) as { ended: number }).ended, 1); assert.deepEqual([w.row().subscription_status, w.row().features, w.sent.at(-1)!.state], ['canceled', { ai: true }, 'cancelled']);
  assert.equal(w.t.laruhp_company_plans[1].subscription_status, 'active'); assert.match(w.mails[1][0], /終わりました/); assert.match(manualMail('soon', { cid: 'c', name: 'n', until: '2027-02-05' }).text, /請求書をお送りください/);
  assert.equal((await endManual(w.deps, 'cmp_a')).ok, false, 'もう終わっている'); assert.equal((await endManual(w.deps, 'cmp_old')).ok, false, '印の無い契約は、ここでは終えない');
});
test('larubot へ届かなかった知らせ：控えて、送り直す。届いたら印を消す。1 日たったものは、毎晩だけ', async () => {
  const w = world(null, { down: true });
  assert.equal(((await startManual(w.deps, { cid: 'cmp_a', plan: 'set-lite', until: '2028-01-09' }, NOW)) as { sent: boolean }).sent, false);
  assert.equal((w.row().features as MemRow).laru_unsent, NOW.toISOString()); assert.deepEqual(await resendContracts(w.deps, true, NOW), { tried: 1, sent: 0 }); assert.equal((w.row().features as MemRow).laru_unsent, NOW.toISOString(), 'はじめに届かなかった時刻のまま');
  w.state.down = false; const later = new Date(NOW.getTime() + 2 * 86_400_000);
  assert.deepEqual(await resendContracts(w.deps, true, later), { tried: 0, sent: 0 }, '5 分ごとの見回りでは、もう送らない'); assert.deepEqual(await resendContracts(w.deps, false, later), { tried: 1, sent: 1 });
  assert.deepEqual([w.sent[0].plan, w.sent[0].eventAt], ['set-lite', later.toISOString()]); assert.equal('laru_unsent' in (w.row().features as MemRow), false); assert.deepEqual(await resendContracts(w.deps), { tried: 0, sent: 0 });
  // 届かないまま契約が終わったときは、いまの状態（終わり）を送る
  w.state.down = true; await tellLarubot(w.deps, 'cmp_a', { plan: 'hp-bot-seo', status: 'canceled', features: w.row().features }, NOW.toISOString()); w.row().subscription_status = 'canceled'; w.state.down = false;
  await resendContracts(w.deps); assert.equal(w.sent.at(-1)!.state, 'cancelled');
  assert.match(read('app/api/cron/store-reconcile/route.ts'), /resendContracts\(deps, unsentOnly\)/); assert.match(read('app/api/cron/subscription-sync/route.ts'), /sweepManual\(/);
});
test('はじめかたのメール：セットだけ。請求書・最後の日が書いてある', async () => {
  const box: Array<[string, string]> = [], send = async (to: string, m: { text: string }) => { box.push([to, m.text]); return true; };
  assert.equal(await mailSetStart('a@example.com', 'hp-bot', '2028-01-09', 'k', send), false); assert.equal(await mailSetStart('a@example.com', 'set-pro', '2028-01-09', 'k', send), true);
  assert.match(box[0][1], /請求書（銀行振込）/); assert.match(box[0][1], /2028年1月9日まで/); assert.doesNotMatch(box[0][1], /年払い|はじめの月は無料/);
});

test('試しの購入（TestFlight など）の契約だけは、請求書の契約に替えられる。替えたあとのストアの更新では、書き替わらない', async () => {
  const row = { plan: 'hp', subscription_status: 'active', billing_source: 'app_store', store_ref: 'ref1', features: { ai: true } };
  const w = world(row); w.t.laruhp_store_subscriptions = [{ store_ref: 'ref1', environment: 'sandbox' }];
  assert.equal((await startManual(w.deps, { cid: 'cmp_a', plan: 'set-lite', until: '2027-01-31' }, NOW)).ok, true); assert.deepEqual([w.row().plan, w.row().billing_source, w.row().store_ref, (w.row().features as MemRow).set, w.sent[0].plan], ['hp-bot-seo', 'manual', null, 'set-lite', 'set-lite']);
  const up = await applyStorePlan(w.deps.db as never, { cid: 'cmp_a', plan: 'hp', status: 'active', periodEnd: '2027-01-12T00:00:00Z', billingSource: 'app_store', storeRef: 'ref1' }); assert.deepEqual([up, w.row().billing_source], ['web_active', 'manual']);
  // 本物の購入・控えが読めない・控えの無い購入は、これまでどおり断る
  for (const subs of [[{ store_ref: 'ref1', environment: 'production' }], [], [{ store_ref: 'other', environment: 'sandbox' }]]) { const x = world(row); x.t.laruhp_store_subscriptions = subs; const r = await startManual(x.deps, { cid: 'cmp_a', plan: 'set-lite', until: '2027-01-31' }, NOW); assert.deepEqual([r.ok, 'status' in r && r.status, x.row().billing_source], [false, 409, 'app_store']); }
});
