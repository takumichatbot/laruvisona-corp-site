// 決済の口座をつなぐ（Stripe の登録の画面へ）。larubot.tokyo 側の 10 回目の返事の 5 章。2026-12-17 に共通の関数にした
// 使う所：/api/laru/payments/connect（Web・アプリ）・/api/sites/[id]/shop/payments の POST（Web のショップの画面。LARU アカウントの形）
//
// - 会社の管理者（admin）だけ。書き込みと同じく、画面の会社（x-laru-cid）とトークンの会社が違えば 409（呼ぶ側で確かめる）
// - larubot の口（POST /api/v1/payments/connect/link）を、その人のアクセストークンで呼ぶ。戻り先は larubot に登録した 2 つだけ
// - 答えの URL は 1 回だけ使え、数分で切れる（Stripe の決まり）。押されたときに呼んで、すぐ開く。控えない・記録に出さない
import { NextResponse } from 'next/server';
import type { HpContext } from '@/lib/hp-account/context';
import { larubotConfigFromEnv } from '@/lib/laru-auth/larubot-token';
import { larubotEndpoints } from '@/lib/laru-auth/oauth-client';
import { LarubotApiError, connectLink, forgetPayments, paymentsReturnTo } from '@/lib/laru-auth/hp-server-client';
import { webTokenForClient } from './web-login';

const NO_STORE = { 'cache-control': 'no-store' };

function appOrigin(req: Request): string {
  return (process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin).replace(/\/$/, '');
}

/** 管理者・会社の確かめは、呼ぶ側で済ませておく */
export async function openPaymentsConnect(req: Request, ctx: HpContext): Promise<Response> {
  const larubot = larubotConfigFromEnv();
  const t = ctx.larubotToken;
  if (!larubot || !t || ctx.scope.mode !== 'larubot' || !ctx.scope.cid) return NextResponse.json({ error: 'not_configured' }, { status: 503, headers: NO_STORE });
  // Web で、エージェンシーの会社のままクライアントの会社を開いているとき：larubot は札の会社に口座をつなぐので、その会社の札を取ってから呼ぶ
  let token = t.value;
  if (ctx.scope.viaAgency) {
    const own = ctx.scope.agency && t.via === 'web' ? await webTokenForClient(ctx.scope.cid, ctx.scope.agency) : null;
    if (!own) return NextResponse.json({ error: 'この会社の入金先の登録を開けませんでした。少し時間をおいてもう一度お試しください', code: 'client_token' }, { status: 503, headers: NO_STORE });
    token = own;
  }
  try {
    const link = await connectLink(larubotEndpoints(larubot.issuer), token, paymentsReturnTo(appOrigin(req), t.via));
    forgetPayments(ctx.scope.cid); // 戻ってきたら読み直す
    return NextResponse.json({ url: link.url, expires_at: link.expiresAt }, { headers: NO_STORE });
  } catch (e) {
    const code = e instanceof LarubotApiError ? e.code : 'network';
    console.error('[laru/payments/connect] Stripe の登録の画面を開けません', code);
    if (e instanceof LarubotApiError) {
      if (e.status === 401) return NextResponse.json({ error: 'Unauthorized', code }, { status: 401, headers: NO_STORE });
      if (e.status === 403) return NextResponse.json({ error: 'この操作は、会社の管理者だけができます', code: 'perm_admin_required' }, { status: 403, headers: NO_STORE });
      if (e.status === 404) return NextResponse.json({ error: 'company_not_found' }, { status: 404, headers: NO_STORE });
      if (e.status === 429 || e.status === 503) {
        return NextResponse.json(
          { error: '決済の登録の画面を開けませんでした。少し時間をおいてもう一度お試しください', code },
          { status: e.status, headers: { ...NO_STORE, ...(e.retryAfter !== null ? { 'retry-after': String(e.retryAfter) } : {}) } },
        );
      }
    }
    return NextResponse.json({ error: '決済の登録の画面を開けませんでした', code }, { status: 502, headers: NO_STORE });
  }
}
