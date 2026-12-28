// 会社ごと・月ごとの利用の枠（2026-12-16・オーナーの方針：一定まで無料＋有料プラン。全体の上限は置かない）
//
// - LARU アカウントの形だけ（今の形＝Supabase は何も変えない）。運営（確かめたメール）は数えない
// - クライアントの会社（エージェンシー）は、エージェンシーの会社の枠で合わせて数える
// - AI：無料も有料も、会社ごとに月の原価の上限（円）。使う前に「上限に届いていないか」を見て、使ったあとに実際の原価
//   （返ってきたトークンの数×公開価格）を足す。サイトが大きいほど 1 回の額が大きいので、回数は決めない。
//   利用者には回数も額も見せず、上限に来たら「上限に達しました」とだけ出す（最後の 1 回で少し超えることはある）
// - 写真の追加：無料の会社だけ、月の枚数
// - 無料でできること：サイト 1 つを作る・AI で作る・直す・プレビュー。公開・独自ドメイン・ネットショップ・メール配信は有料プランから
// - 上限の額：有料はプラン料金のおよそ 2 割（LARU HP 1,980 円なら 400 円＝サイトをまるごと作るなら 50 回前後。オーナーと決めた目安）
import { NextResponse } from 'next/server';
import { isAdminEmail } from '@/lib/adminAuth';
import type { HpContext } from './context';
import type Anthropic from '@anthropic-ai/sdk';
import { createWithFallback } from '../ai-claude';
import { GEMINI_IMAGE_YEN } from '../gemini';

export const FREE_PLAN = 'free';

/** 1 円＝100（DB の額は 1/100 円） */
const SEN = 100;

/** 会社ごとの月の AI の原価の上限（円）。プランの名前は lib/plan-limits.ts と同じ */
export const PLAN_MONTHLY_AI_YEN: Readonly<Record<string, number>> = {
  free: 100,
  hp: 400,
  lite: 600,
  'hp-bot': 1000,
  'hp-bot-seo': 2000,
  agency: 4000,
};

/** 無料の会社の月の写真の追加（枚） */
export const FREE_MONTHLY_UPLOADS = 100;

/**
 * AI を呼ぶ機能の名前（1 時間あたりの回数の名前＝scope）と、使う前に足す決まった額（円）。
 * 0 は「使ったあとに実際の原価を足す」（Claude。route で meteredAnthropic を通す）。
 * 決まった額は、トークンの数を数えないもの（Gemini の写真 1 枚・読み取り）と、とても小さいもの（短い判定）
 */
export const AI_SCOPE_UPFRONT_YEN: Readonly<Record<string, number>> = {
  'site-copy': 0,
  affiliate: 0,          // アフィリエイトの、テーマの案・話を記事に・次の記事（app/api/ai/affiliate）
  'affiliate-ask': 0,    // 同じ画面の、分からない所の質問
  'studio-section': 0,
  assistant: 0,
  'image-generation': GEMINI_IMAGE_YEN, // Gemini の写真（1 枚 0.034 ドルほど＋頼む文）
  'studio-design-intent': 1, // 短い判定（Haiku・出力 120 トークンまで）
  'studio-design-review': 1,
};

/**
 * Claude の公開価格（ドル／100 万トークン。2026-12-22 に確かめた：https://platform.claude.com/docs/en/about-claude/pricing）。知らないモデルは一番高いものとして数える。
 * long：頼む文が 10 万トークンを超えたときの価格（Haiku 5.5 だけ）
 */
const ANTHROPIC_USD_PER_MTOK: Readonly<Record<string, { in: number; out: number; long?: { in: number; out: number } }>> = {
  'claude-haiku-5-5': { in: 0.1, out: 0.5, long: { in: 0.5, out: 2.5 } },
  'claude-sonnet-5-6': { in: 2, out: 10 },
  'claude-haiku-4-5': { in: 1, out: 5 },
  'claude-sonnet-4-6': { in: 3, out: 15 },
  'claude-opus-4-8': { in: 5, out: 25 },
};
/** ドル円は多めに（2026-12-11 は 161 円台） */
const JPY_PER_USD = 165;

export type AnthropicUsage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
};

/** 実際の原価（1/100 円・切り上げ）。キャッシュの書き込みは入力の 1.25 倍・読み込みは 0.1 倍 */
export function anthropicCostSen(model: string | null | undefined, usage: AnthropicUsage | null | undefined): number {
  const key = Object.keys(ANTHROPIC_USD_PER_MTOK).find((k) => (model ?? '').startsWith(k));
  const n = (v: number | null | undefined) => (typeof v === 'number' && v > 0 ? v : 0);
  const listed = key ? ANTHROPIC_USD_PER_MTOK[key] : { in: 5, out: 25 };
  const asked = n(usage?.input_tokens) + n(usage?.cache_creation_input_tokens) + n(usage?.cache_read_input_tokens);
  const price = 'long' in listed && listed.long && asked > 100_000 ? listed.long : listed;
  const inputEq = n(usage?.input_tokens) + n(usage?.cache_creation_input_tokens) * 1.25 + n(usage?.cache_read_input_tokens) * 0.1;
  const usd = (inputEq * price.in + n(usage?.output_tokens) * price.out) / 1_000_000;
  return Math.ceil(usd * JPY_PER_USD * SEN);
}

export function isFreePlan(plan: string | null | undefined): boolean {
  return plan === FREE_PLAN;
}

/** 日本時間のその月の 1 日（YYYY-MM-01） */
export function jstMonthStart(now = new Date()): string {
  const jst = new Date(now.getTime() + 9 * 3600_000);
  return `${jst.getUTCFullYear()}-${String(jst.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** 数え直す時（日本時間の次の月の 1 日 0 時） */
export function nextResetAt(now = new Date()): string {
  const jst = new Date(now.getTime() + 9 * 3600_000);
  return new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() + 1, 1) - 9 * 3600_000).toISOString();
}

type Counted = HpContext & { scope: { mode: 'larubot'; cid: string; agency?: string } };
function countedCtx(ctx: HpContext): ctx is Counted {
  return ctx.scope.mode === 'larubot' && !!ctx.scope.cid && !isAdminEmail(ctx.user.email);
}
/** 数える会社。クライアントの会社の分は、エージェンシーの会社の枠で合わせて数える（会社を増やしても、枠は増えない） */
const budgetCid = (ctx: Counted): string => ctx.scope.agency ?? ctx.scope.cid;

function budgetFor(plan: string | null, kind: 'ai' | 'upload'): number | null {
  if (kind === 'upload') return isFreePlan(plan) ? FREE_MONTHLY_UPLOADS : null;
  const yen = plan ? PLAN_MONTHLY_AI_YEN[plan] : undefined;
  return typeof yen === 'number' ? yen * SEN : null;
}

function limitMessage(plan: string | null, kind: 'ai' | 'upload'): string {
  if (kind === 'upload') return '今月の無料の写真の追加は上限に達しました。来月1日にもどります。有料プランにすると続けて追加できます。';
  if (isFreePlan(plan)) return '今月の無料のAIは上限に達しました。来月1日にもどります。有料プランにすると続けて使えます。';
  if (plan === 'agency') return '今月のAIは上限に達しました。来月1日にもどります。';
  return '今月のAIは上限に達しました。来月1日にもどります。上のプランにすると、もっと使えます。';
}

/** 使ったあとに実際の原価を足す相手（使う前の確かめを通った要求だけ） */
const meters = new WeakMap<HpContext, { cid: string }>();

/**
 * 使う前の確かめ。上限に届いていなければ amountYen（決まった額。AI の多くは 0）を足して null。
 * 届いていれば 429（code: usage_limit・数え直す日時つき）、数えられなければ 503。数えない会社・運営・今の形は null。
 */
export async function claimUsage(ctx: HpContext, plan: string | null, kind: 'ai' | 'upload', amountYen: number): Promise<Response | null> {
  if (!countedCtx(ctx)) return null;
  const budget = budgetFor(plan, kind);
  if (budget === null) return null;
  const amount = kind === 'ai' ? Math.ceil(Math.max(0, amountYen) * SEN) : Math.max(0, Math.ceil(amountYen));
  const { data, error } = await ctx.service().rpc('laruhp_claim_usage_budget', {
    p_cid: budgetCid(ctx), p_kind: kind, p_amount: amount, p_budget: budget,
  });
  if (error || !data || typeof data !== 'object') {
    return NextResponse.json({ error: '利用の上限を確認できません。少し時間をおいてください。' }, { status: 503 });
  }
  if ((data as { ok?: unknown }).ok !== true) {
    return NextResponse.json({ error: limitMessage(plan, kind), code: 'usage_limit', kind, resets_at: nextResetAt() }, { status: 429 });
  }
  if (kind === 'ai') meters.set(ctx, { cid: budgetCid(ctx) });
  return null;
}

/** 使ったあと：実際の原価を足す（足せなくても利用者の答えは止めない。記録だけ残す） */
export async function addAiCost(ctx: HpContext, sen: number): Promise<void> {
  const m = meters.get(ctx);
  if (!m || !(sen > 0)) return;
  const { error } = await ctx.service().rpc('laruhp_add_usage_budget', { p_cid: m.cid, p_kind: 'ai', p_amount: Math.min(100000, Math.ceil(sen)) });
  if (error) console.error('[hp/usage] AI の原価を足せませんでした:', m.cid, sen);
}

type CreateFn = (...args: never[]) => unknown;
/**
 * Claude の呼び出しを、会社の月の枠に数える形にする（route で aiAccessRefusal を通ったあとに使う）。
 * 返ってきた usage と model から実際の原価を足す。数えない会社・今の形では、そのまま呼ぶだけ
 */
export function meteredAnthropic<C extends { messages: { create: CreateFn } }>(ctx: HpContext, client: C): C {
  const messages = new Proxy(client.messages, {
    get(target, prop, receiver) {
      if (prop !== 'create') return Reflect.get(target, prop, receiver);
      return async (...args: never[]) => {
        const create = (p: Anthropic.MessageCreateParamsNonStreaming, o?: Anthropic.RequestOptions) => (target.create as unknown as (...a: unknown[]) => Promise<Anthropic.Message>).apply(target, o === undefined ? [p] : [p, o]);
        const res = await createWithFallback(create, args[0] as unknown as Anthropic.MessageCreateParamsNonStreaming, args[1] as unknown as Anthropic.RequestOptions | undefined);
        const r = res as { model?: string; usage?: AnthropicUsage } | null;
        const params = args[0] as unknown as { model?: string } | undefined;
        await addAiCost(ctx, anthropicCostSen(r?.model ?? params?.model, r?.usage));
        return res;
      };
    },
  });
  return new Proxy(client, { get: (target, prop, receiver) => (prop === 'messages' ? messages : Reflect.get(target, prop, receiver)) });
}

export type UsageLimitsView = {
  /** 今月の AI が上限に達したか（額や割合は出さない） */
  ai: { reached: boolean };
  /** 無料の会社の写真の追加が上限に達したか（有料は null） */
  upload: { reached: boolean } | null;
  resets_at: string;
};

/** 今月、上限に達しているか（画面に出す）。数えない会社・今の形は null。読めなければ { ok:false } */
export async function readUsageLimits(ctx: HpContext, plan: string | null): Promise<{ ok: true; view: UsageLimitsView | null } | { ok: false }> {
  if (!countedCtx(ctx)) return { ok: true, view: null };
  const ai = budgetFor(plan, 'ai');
  if (ai === null) return { ok: true, view: null };
  const { data, error } = await ctx.service().from('laruhp_usage_budget')
    .select('kind, used').eq('cid', budgetCid(ctx)).eq('month', jstMonthStart());
  if (error || !Array.isArray(data)) return { ok: false };
  const used = (kind: string) => Number((data as Array<{ kind: string; used: number }>).find((r) => r.kind === kind)?.used ?? 0);
  const upload = budgetFor(plan, 'upload');
  return {
    ok: true,
    view: {
      ai: { reached: used('ai') >= ai },
      upload: upload === null ? null : { reached: used('upload') >= upload },
      resets_at: nextResetAt(),
    },
  };
}
