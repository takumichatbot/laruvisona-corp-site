import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  AI_SCOPE_UPFRONT_YEN, anthropicCostSen, claimUsage, FREE_MONTHLY_UPLOADS, jstMonthStart, meteredAnthropic, nextResetAt, PLAN_MONTHLY_AI_YEN, readUsageLimits,
} from '../lib/hp-account/usage-budget.ts';
import { planForUse } from '../lib/hp-account/plan.ts';
import { getSiteLimit, getSequenceLimit, hasFeature, PLAN_FEATURES } from '../lib/plan-limits.ts';
import { siteCreationAccess } from '../lib/site-creation-access.ts';
import type { HpContext } from '../lib/hp-account/context.ts';

type Answer = { data: unknown; error: unknown };
function fakeCtx(opts: { mode?: 'larubot' | 'supabase'; email?: string; claim?: Answer; add?: Answer; rows?: unknown; readError?: unknown } = {}) {
  const calls: string[] = [];
  const q = {
    select: () => q,
    eq: (c: string, v: string) => { calls.push(`eq ${c}=${v}`); return q; },
    then: (f: (r: unknown) => unknown) => Promise.resolve({ data: opts.rows ?? [], error: opts.readError ?? null }).then(f),
  };
  const db = {
    from: (t: string) => { calls.push(`from ${t}`); return q; },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push(`${fn} ${JSON.stringify(args)}`);
      return fn === 'laruhp_add_usage_budget' ? (opts.add ?? { data: null, error: null }) : (opts.claim ?? { data: { ok: true }, error: null });
    },
  };
  const mode = opts.mode ?? 'larubot';
  const ctx = {
    mode, user: { id: 'u1', email: opts.email ?? 'a@example.com' },
    scope: mode === 'larubot' ? { mode, userId: 'u1', cid: 'cmp_a', perm: 'admin' } : { mode, userId: 'u1' },
    db, service: () => db,
  } as unknown as HpContext;
  return { ctx, calls };
}

test('月：日本時間の 1 日から。数え直すのは日本時間の次の月の 1 日 0 時', () => {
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
  assert.deepEqual(siteCreationAccess('a@example.com', 'free', 'active', []), { paying: false, limit: 1 });
  assert.deepEqual(siteCreationAccess('a@example.com', 'hp-bot', 'active', []), { paying: true, limit: 2 });
});

test('月の AI の上限：全プランにある。有料はプラン料金のおよそ 2 割（LARU HP 1,980 円なら 400 円）。無料より有料が多い', () => {
  assert.deepEqual(Object.keys(PLAN_MONTHLY_AI_YEN).sort(), Object.keys(PLAN_FEATURES).sort(), 'プランの名前は lib/plan-limits.ts と同じ');
  const price: Record<string, number> = { hp: 1980, lite: 2980, 'hp-bot': 4980, 'hp-bot-seo': 9800, agency: 19800 };
  for (const [plan, yen] of Object.entries(price)) {
    const r = PLAN_MONTHLY_AI_YEN[plan] / yen;
    assert.ok(r >= 0.18 && r <= 0.22, `${plan} ${PLAN_MONTHLY_AI_YEN[plan]} 円は料金の ${r}`);
    assert.ok(PLAN_MONTHLY_AI_YEN[plan] > PLAN_MONTHLY_AI_YEN.free, plan);
  }
  assert.equal(FREE_MONTHLY_UPLOADS, 100);
});

test('実際の原価：トークンの数×公開価格（1/100 円・切り上げ）。知らないモデルは一番高い値で数える', () => {
  // Sonnet 4.6：入力 3,000・出力 2,000 → (0.009+0.03) ドル×165 円＝6.435 円
  assert.equal(anthropicCostSen('claude-sonnet-4-6', { input_tokens: 3000, output_tokens: 2000 }), 644);
  // Haiku 4.5：入力 10,000・出力 1,000 → 0.015 ドル＝2.475 円（サイトが大きいほど入力が増えて高くなる）
  assert.equal(anthropicCostSen('claude-haiku-4-5-20251001', { input_tokens: 10000, output_tokens: 1000 }), 248);
  assert.ok(anthropicCostSen('claude-haiku-4-5-20251001', { input_tokens: 40000, output_tokens: 1000 }) > 248 * 2);
  // キャッシュの書き込みは 1.25 倍・読み込みは 0.1 倍
  assert.equal(anthropicCostSen('claude-haiku-4-5-20251001', { cache_creation_input_tokens: 8000, cache_read_input_tokens: 10000 }), Math.ceil(((8000 * 1.25 + 1000) / 1e6) * 165 * 100));
  assert.equal(anthropicCostSen('claude-future-9', { input_tokens: 1000, output_tokens: 1000 }), Math.ceil(((1000 * 5 + 1000 * 25) / 1e6) * 165 * 100));
  assert.equal(anthropicCostSen(null, null), 0);
});

test('使う前の確かめ：上限に届いていなければ通す。届いていたら 429（usage_limit・回数や額は出さない）。数えない会社・運営・今の形は見ない', async () => {
  const ok = fakeCtx();
  assert.equal(await claimUsage(ok.ctx, 'hp', 'ai', 0), null);
  assert.deepEqual(ok.calls, ['laruhp_claim_usage_budget {"p_cid":"cmp_a","p_kind":"ai","p_amount":0,"p_budget":40000}']);
  const img = fakeCtx();
  await claimUsage(img.ctx, 'free', 'ai', AI_SCOPE_UPFRONT_YEN['image-generation']);
  assert.deepEqual(img.calls, ['laruhp_claim_usage_budget {"p_cid":"cmp_a","p_kind":"ai","p_amount":700,"p_budget":10000}']);
  const over = fakeCtx({ claim: { data: { ok: false, used: 40100 }, error: null } });
  const r = await claimUsage(over.ctx, 'hp', 'ai', 0);
  assert.equal(r?.status, 429);
  const body = await r!.json();
  assert.equal(body.code, 'usage_limit');
  assert.match(body.error, /上限に達しました/);
  assert.match(body.error, /上のプラン/);
  assert.ok(!/\d+\s*(円|回|%)/.test(body.error), `回数や額を出さない ${body.error}`);
  assert.ok(!('used' in body) && !('budget' in body));
  assert.match((await (await claimUsage(fakeCtx({ claim: { data: { ok: false }, error: null } }).ctx, 'free', 'ai', 0))!.json()).error, /有料プラン/);
  assert.equal((await claimUsage(fakeCtx({ claim: { data: null, error: { message: 'down' } } }).ctx, 'hp', 'ai', 0))?.status, 503);
  // 写真の枚数は無料だけ
  const up = fakeCtx();
  await claimUsage(up.ctx, 'free', 'upload', 1);
  assert.deepEqual(up.calls, ['laruhp_claim_usage_budget {"p_cid":"cmp_a","p_kind":"upload","p_amount":1,"p_budget":100}']);
  const paidUp = fakeCtx();
  assert.equal(await claimUsage(paidUp.ctx, 'hp', 'upload', 1), null);
  assert.deepEqual(paidUp.calls, []);
  const sb = fakeCtx({ mode: 'supabase' });
  assert.equal(await claimUsage(sb.ctx, 'hp', 'ai', 0), null);
  assert.deepEqual(sb.calls, []);
  const before = process.env.ADMIN_EMAIL;
  process.env.ADMIN_EMAIL = 'ops@example.com';
  try {
    const op = fakeCtx({ email: 'ops@example.com' });
    assert.equal(await claimUsage(op.ctx, 'free', 'ai', 7), null);
    assert.deepEqual(op.calls, [], '運営は数えない');
  } finally {
    if (before === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = before;
  }
});

test('使ったあと：Claude の答えの usage から実際の原価を足す。確かめを通っていない要求・失敗した呼び出しは足さない', async () => {
  const f = fakeCtx();
  const client = { messages: { create: async (p: { model: string }) => ({ model: p.model, usage: { input_tokens: 3000, output_tokens: 2000 }, content: [] }) }, other: 1 };
  // 確かめ（claimUsage）を通る前は、呼んでも足さない
  await meteredAnthropic(f.ctx, client).messages.create({ model: 'claude-sonnet-4-6' });
  assert.equal(f.calls.length, 0);
  await claimUsage(f.ctx, 'hp', 'ai', 0);
  const res = await meteredAnthropic(f.ctx, client).messages.create({ model: 'claude-sonnet-4-6' });
  assert.equal((res as { model: string }).model, 'claude-sonnet-4-6', '答えはそのまま返す');
  assert.equal(f.calls.at(-1), 'laruhp_add_usage_budget {"p_cid":"cmp_a","p_kind":"ai","p_amount":644}');
  assert.equal(meteredAnthropic(f.ctx, client).other, 1, 'ほかの所はそのまま');
  // 1 つの要求で 2 回呼べば 2 回足す
  await meteredAnthropic(f.ctx, client).messages.create({ model: 'claude-haiku-4-5-20251001' });
  assert.equal(f.calls.filter((c) => c.startsWith('laruhp_add_usage_budget')).length, 2);
  // 呼び出しが失敗したら足さずに、そのまま投げる
  const n = f.calls.length;
  const failing = { messages: { create: async () => { throw new Error('overloaded'); } } };
  await assert.rejects(meteredAnthropic(f.ctx, failing).messages.create(), /overloaded/);
  assert.equal(f.calls.length, n);
  // 足せなくても（DB の不調）、利用者の答えは止めない
  const down = fakeCtx({ add: { data: null, error: { message: 'down' } } });
  await claimUsage(down.ctx, 'hp', 'ai', 0);
  const errors: unknown[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { errors.push(a); };
  try {
    assert.ok(await meteredAnthropic(down.ctx, client).messages.create({ model: 'claude-sonnet-4-6' }));
  } finally { console.error = orig; }
  assert.equal(errors.length, 1);
});

test('Claude を呼ぶ AI の route は、どれも会社の月の枠に数える形（meteredAnthropic）で呼ぶ', () => {
  const dir = new URL('../app/api/ai/', import.meta.url);
  const missing: string[] = [];
  for (const name of fs.readdirSync(dir)) {
    const file = new URL(`${name}/route.ts`, dir);
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    if (!/aiAccessRefusal\(/.test(src)) continue;
    const all = src.match(/messages\.create\(/g)?.length ?? 0;
    const metered = src.match(/meteredAnthropic\(c\.ctx, [\w.]+(?:\(\))?\)\.messages\.create\(/g)?.length ?? 0;
    if (all !== metered) missing.push(`${name}（${all - metered} か所）`);
  }
  assert.deepEqual(missing, [], `数えずに Claude を呼んでいる：${missing.join('・')}`);
});

test('使えるプラン：有料の契約が使える会社はそのまま。無い・止まった・遅れ・知らないプランは free（請求の情報は残す）', () => {
  assert.equal(planForUse({ plan: 'hp-bot', subscription_status: 'active' }).plan, 'hp-bot');
  assert.equal(planForUse({ plan: 'hp', subscription_status: 'trialing' }).plan, 'hp');
  assert.deepEqual(planForUse(null), { plan: 'free', subscription_status: 'active' });
  const late = planForUse({ plan: 'hp', subscription_status: 'past_due', stripe_customer_id: 'cus_x' });
  assert.deepEqual([late.plan, late.subscription_status, late.stripe_customer_id], ['free', 'active', 'cus_x']);
  assert.equal(planForUse({ plan: 'standard', subscription_status: 'active' }).plan, 'free');
});

test('画面に出すもの：上限に達したかだけ（額・割合・回数は出さない）。写真は無料だけ。数えない会社・今の形は null', async () => {
  const f = fakeCtx({ rows: [{ kind: 'ai', used: 9999 }, { kind: 'upload', used: 100 }] });
  const r = await readUsageLimits(f.ctx, 'free');
  assert.ok(r.ok && r.view);
  if (r.ok && r.view) {
    assert.deepEqual([r.view.ai, r.view.upload], [{ reached: false }, { reached: true }]);
    assert.equal(r.view.resets_at, nextResetAt());
  }
  assert.ok(f.calls.includes('from laruhp_usage_budget') && f.calls.includes('eq cid=cmp_a') && f.calls.includes(`eq month=${jstMonthStart()}`), f.calls.join(' '));
  const paid = await readUsageLimits(fakeCtx({ rows: [{ kind: 'ai', used: 40000 }] }).ctx, 'hp');
  assert.deepEqual(paid.ok && paid.view && [paid.view.ai, paid.view.upload], [{ reached: true }, null]);
  assert.deepEqual(await readUsageLimits(fakeCtx({ mode: 'supabase' }).ctx, 'free'), { ok: true, view: null });
  assert.deepEqual(await readUsageLimits(fakeCtx({ readError: { message: 'down' } }).ctx, 'free'), { ok: false });
});
