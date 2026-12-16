import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_COST_YEN, FREE_MONTHLY, jstMonthStart, nextResetAt, readFreeBudget, SITE_GENERATION_COST_YEN } from '../lib/hp-account/usage-budget.ts';
import { planForUse } from '../lib/hp-account/plan.ts';
import { getSiteLimit, getSequenceLimit, hasFeature } from '../lib/plan-limits.ts';
import { siteCreationAccess } from '../lib/site-creation-access.ts';
import type { HpContext } from '../lib/hp-account/context.ts';

test('無料の枠の月：日本時間の 1 日から。数え直すのは日本時間の次の月の 1 日 0 時', () => {
  assert.equal(jstMonthStart(new Date('2026-12-31T14:59:59Z')), '2026-12-01');
  assert.equal(jstMonthStart(new Date('2026-12-31T15:00:00Z')), '2027-01-01', '日本時間の 1/1 0:00');
  assert.equal(nextResetAt(new Date('2026-12-16T03:00:00Z')), '2026-12-31T15:00:00.000Z');
  assert.equal(nextResetAt(new Date('2026-12-31T15:00:00Z')), '2027-01-31T15:00:00.000Z');
});

test('無料の範囲：作る・AI・プレビューまで。公開・ネットショップ・メール配信は有料。サイトは 1 つ', () => {
  assert.ok(hasFeature('free', 'builder'));
  for (const f of ['publish', 'shop', 'sequences', 'larubot', 'seo', 'translate']) assert.equal(hasFeature('free', f), false, f);
  assert.equal(getSiteLimit('free'), 1);
  assert.equal(getSequenceLimit('free'), 0);
  // 無料は契約ではない（作れる数は FREE_SITE_LIMIT）。今の形の契約の判定は変わらない
  assert.deepEqual(siteCreationAccess('a@example.com', 'free', 'active', []), { paying: false, limit: 1 });
  assert.deepEqual(siteCreationAccess('a@example.com', 'hp-bot', 'active', []), { paying: true, limit: 2 });
  // 原価の目安：1 回の額は月の枠より小さい（1 回目から断らない）。サイトをまるごと作るのが一番高い
  assert.equal(FREE_MONTHLY.ai, 150);
  assert.ok(Object.values(AI_COST_YEN).every((y) => y > 0 && y <= SITE_GENERATION_COST_YEN));
});

test('使えるプラン：有料の契約が使える会社はそのまま。無い・止まった・遅れ・知らないプランは free（請求の情報は残す）', () => {
  assert.equal(planForUse({ plan: 'hp-bot', subscription_status: 'active' }).plan, 'hp-bot');
  assert.equal(planForUse({ plan: 'hp', subscription_status: 'trialing' }).plan, 'hp');
  assert.deepEqual(planForUse(null), { plan: 'free', subscription_status: 'active' });
  const late = planForUse({ plan: 'hp', subscription_status: 'past_due', stripe_customer_id: 'cus_x' });
  assert.deepEqual([late.plan, late.subscription_status, late.stripe_customer_id], ['free', 'active', 'cus_x']);
  assert.equal(planForUse({ plan: 'standard', subscription_status: 'active' }).plan, 'free');
});

test('無料の枠の表示：AI は使った割合（円は出さない）・写真は枚数。有料・今の形は出さない', async () => {
  const seen: string[] = [];
  const ctx = (mode: 'larubot' | 'supabase', rows: unknown, error: unknown = null) => {
    const q = { select: () => q, eq: (c: string, v: string) => { seen.push(`${c}=${v}`); return q; }, then: (f: (r: unknown) => unknown) => Promise.resolve({ data: rows, error }).then(f) };
    const db = { from: (t: string) => { seen.push(t); return q; } };
    return { mode, user: { id: 'u', email: 'a@example.com' }, scope: mode === 'larubot' ? { mode, userId: 'u', cid: 'cmp_a', perm: 'admin' } : { mode, userId: 'u' }, db, service: () => db } as unknown as HpContext;
  };
  const r = await readFreeBudget(ctx('larubot', [{ kind: 'ai', used: 50 }, { kind: 'upload', used: 7 }]), 'free');
  assert.ok(r.ok && r.view);
  if (r.ok && r.view) {
    assert.deepEqual([r.view.ai.used_ratio, r.view.upload.used, r.view.upload.limit], [0.33, 7, 100]);
    assert.ok(!('used' in r.view.ai), '円は出さない');
  }
  assert.ok(seen.includes('laruhp_usage_budget') && seen.includes('cid=cmp_a') && seen.includes(`month=${jstMonthStart()}`), seen.join(' '));
  assert.deepEqual(await readFreeBudget(ctx('larubot', []), 'hp'), { ok: true, view: null });
  assert.deepEqual(await readFreeBudget(ctx('supabase', []), 'free'), { ok: true, view: null });
  assert.deepEqual(await readFreeBudget(ctx('larubot', null, { message: 'down' }), 'free'), { ok: false });
  const full = await readFreeBudget(ctx('larubot', [{ kind: 'ai', used: 151 }]), 'free');
  assert.equal(full.ok && full.view?.ai.used_ratio, 1);
});
