import { NextResponse } from 'next/server';
import { hasServiceAccess } from '@/lib/subscription-access';
import { hasFeature } from '@/lib/plan-limits';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { aiAccessRefusal, readPlan } from '@/lib/hp-account/plan';
import { companyChangedRefusal, siteWriteRefusal } from '@/lib/hp-account/scope';

/**
 * 制作画面の AI（文案・言葉で直す・公開前の見直し）の入口の判定を1か所に。
 * 「AIに相談」（app/api/ai/section-proposal）と同じ条件：ログイン・プランに制作機能・契約が有効。
 * 運営アカウントも契約が無ければ使えない（押す前の表示と押した後の答えを変えない）。
 * 契約は、今の形では人（profiles）、LARU アカウントの形では会社（laruhp_company_plans。2026-12-15 つなぎ替え）。
 * LARU アカウントで閲覧のみの人は直せないので、AI も出さない・使わせない。
 */
export type StudioAiAvailability = { available: true } | { available: false; reason: 'login' | 'contract' | 'not-ready' };

/** 契約に制作機能があり、有効か（読めないときも false） */
async function studioContractOk(ctx: HpContext): Promise<boolean> {
  // LARU アカウントの形では、有料の契約が無い会社も「無料」で使える（量は会社の月の枠で数える）
  const r = await readPlan(ctx, 'plan, subscription_status', { requireProfile: true, forUse: true });
  return r.ok && !!r.row && hasFeature(r.row.plan ?? null, 'builder') && hasServiceAccess(r.row.subscription_status);
}

export async function studioAiAvailability(): Promise<StudioAiAvailability> {
  const c = await hpContext();
  // ログインを確かめられない一時的な不調（503）は「準備中」として、AI の欄を出さない
  if (!c.ok) return { available: false, reason: c.response.status === 401 ? 'login' : 'not-ready' };
  if (siteWriteRefusal(c.ctx.scope)) return { available: false, reason: 'not-ready' };
  if (!(await studioContractOk(c.ctx))) return { available: false, reason: 'contract' };
  if (!process.env.ANTHROPIC_API_KEY) return { available: false, reason: 'not-ready' };
  return { available: true };
}

/** 呼び出す前の確認。通れば null。利用回数（1時間あたり）もここで数える */
export async function requireStudioAi(req: Request, scope: string, hourlyLimit: number): Promise<Response | null> {
  const c = await hpContext();
  if (!c.ok) return c.response.status === 401 ? NextResponse.json({ error: 'ログインしてからAIをご利用ください。' }, { status: 401 }) : c.response;
  const refused = siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  if (!(await studioContractOk(c.ctx)))
    return NextResponse.json({ error: 'ご契約の状態を確認してください。' }, { status: 403 });
  return aiAccessRefusal(c.ctx, scope, hourlyLimit);
}
