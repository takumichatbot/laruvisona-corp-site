// 会社ごと・月ごとの無料の枠（2026-12-16・オーナーの方針：一定まで無料＋有料プラン。全体の上限は置かない）
//
// - LARU アカウントの形だけ。HP の有料の契約が使える状態に無い会社（契約なし・止まった・支払いの遅れ）を「無料」とし、
//   AI は原価の目安（円）で、写真の追加は枚数で、会社ごとに月の上限をかける（新しい DB の laruhp_usage_budget）
// - 無料でできること：サイト 1 つを作る・AI で作る・直す・プレビュー。公開・独自ドメイン・ネットショップ・メール配信は有料プランから
// - 有料プランには、いまは月の上限をかけない（1 時間あたりの回数だけ。かけるかはオーナーが決める）
// - 運営（確かめたメール）は数えない（確かめのため。1 時間あたりの回数はかかる）
// - 原価の目安は、公開価格（2026-12-16・1 ドル≈161 円）と各機能の出力の上限から、多めに見積もった 1 回の額
import { NextResponse } from 'next/server';
import { isAdminEmail } from '@/lib/adminAuth';
import type { HpContext } from './context';

export const FREE_PLAN = 'free';

/** AI の 1 回の原価の目安（円）。名前は 1 時間あたりの回数の名前（scope）。無いもの（AI を呼ばないもの）は数えない */
export const AI_COST_YEN: Readonly<Record<string, number>> = {
  'site-copy': 2, //              文案（Claude Haiku 4.5）
  'studio-section': 2, //         節の提案（Haiku）
  'studio-design-intent': 1, //   短い判定（Haiku）
  'studio-design-review': 1,
  assistant: 3, //                直す・まとめる・診断など（Haiku・Gemini Flash）
  'image-generation': 7, //       画像 1 枚（Imagen 4）
};
/** サイトをまるごと作る（Claude Sonnet 4.6・出力 2,500 トークンまで）。app/api/ai/generate が渡す */
export const SITE_GENERATION_COST_YEN = 8;

/** 無料の会社の月の上限（ai は円の目安・upload は枚数） */
export const FREE_MONTHLY = { ai: 150, upload: 100 } as const;
export type BudgetKind = keyof typeof FREE_MONTHLY;

const MESSAGES: Record<BudgetKind, string> = {
  ai: '今月の無料のAIを使い切りました。来月1日にもどります。有料プランにすると続けて使えます。',
  upload: '今月の無料の写真の追加を使い切りました。来月1日にもどります。有料プランにすると続けて追加できます。',
};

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

function counted(ctx: HpContext, plan: string | null): ctx is HpContext & { scope: { mode: 'larubot'; cid: string } } {
  return ctx.scope.mode === 'larubot' && !!ctx.scope.cid && isFreePlan(plan) && !isAdminEmail(ctx.user.email);
}

/**
 * 無料の会社なら、その月の枠から cost を取る。取れたら null、超えるなら 429（code: free_limit）、数えられなければ 503。
 * 無料でない会社・LARU アカウントの形でないとき・運営は、数えずに null。
 */
export async function claimFreeBudget(ctx: HpContext, plan: string | null, kind: BudgetKind, cost: number): Promise<Response | null> {
  if (!counted(ctx, plan) || !(cost > 0)) return null;
  const { data, error } = await ctx.service().rpc('laruhp_claim_usage_budget', {
    p_cid: ctx.scope.cid, p_kind: kind, p_cost: Math.ceil(cost), p_budget: FREE_MONTHLY[kind],
  });
  if (error || !data || typeof data !== 'object') {
    return NextResponse.json({ error: '利用の枠を確認できません。少し時間をおいてください。' }, { status: 503 });
  }
  if ((data as { ok?: unknown }).ok === true) return null;
  return NextResponse.json({ error: MESSAGES[kind], code: 'free_limit', kind, resets_at: nextResetAt() }, { status: 429 });
}

export type FreeBudgetView = {
  /** AI：今月使った割合（0〜1。円は画面に出さない） */
  ai: { used_ratio: number };
  /** 写真の追加：今月の枚数と上限 */
  upload: { used: number; limit: number };
  resets_at: string;
};

/** 今月の無料の枠の使い具合。無料でない・数えない会社は null。読めなければ { ok:false } */
export async function readFreeBudget(ctx: HpContext, plan: string | null): Promise<{ ok: true; view: FreeBudgetView | null } | { ok: false }> {
  if (!counted(ctx, plan)) return { ok: true, view: null };
  const { data, error } = await ctx.service().from('laruhp_usage_budget')
    .select('kind, used').eq('cid', ctx.scope.cid).eq('month', jstMonthStart());
  if (error || !Array.isArray(data)) return { ok: false };
  const used = (kind: BudgetKind) => Number((data as Array<{ kind: string; used: number }>).find((r) => r.kind === kind)?.used ?? 0);
  return {
    ok: true,
    view: {
      ai: { used_ratio: Math.min(1, Math.round((used('ai') / FREE_MONTHLY.ai) * 100) / 100) },
      upload: { used: used('upload'), limit: FREE_MONTHLY.upload },
      resets_at: nextResetAt(),
    },
  };
}
