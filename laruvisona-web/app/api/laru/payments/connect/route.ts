// 決済の口座をつなぐ（Stripe の登録の画面へ）。larubot.tokyo 側の 10 回目の返事の 5 章。LARU アカウントの形のときだけ（今の形では 404）。
//
// - 会社の管理者（admin）だけ。書き込みと同じく、画面の会社（x-laru-cid）とトークンの会社が違えば 409
// - larubot の口（POST /api/v1/payments/connect/link）を、その人のアクセストークンで呼ぶ。戻り先は larubot に登録した 2 つだけ：
//     Web のログイン（セッション）から → https://laruvisona.jp/api/laru/payments/return
//     アプリ（Authorization: Bearer）から → https://laruvisona.jp/api/laru/payments/return/app
// - 答えの URL は 1 回だけ使え、数分で切れる（Stripe の決まり）。押されたときに呼んで、すぐ開く。控えない・記録に出さない
import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { companyChangedRefusal, siteAdminRefusal } from '@/lib/hp-account/scope';
import { larubotConfigFromEnv } from '@/lib/laru-auth/larubot-token';
import { larubotEndpoints } from '@/lib/laru-auth/oauth-client';
import { LarubotApiError, connectLink, forgetPayments, paymentsReturnTo } from '@/lib/laru-auth/hp-server-client';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'cache-control': 'no-store' };

function appOrigin(req: Request): string {
  return (process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin).replace(/\/$/, '');
}

export async function POST(req: Request) {
  if (accountModeOrInvalid() !== 'larubot') return new Response(null, { status: 404 });
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = siteAdminRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  const larubot = larubotConfigFromEnv();
  const t = c.ctx.larubotToken;
  if (!larubot || !t || c.ctx.scope.mode !== 'larubot' || !c.ctx.scope.cid) return NextResponse.json({ error: 'not_configured' }, { status: 503, headers: NO_STORE });

  try {
    const link = await connectLink(larubotEndpoints(larubot.issuer), t.value, paymentsReturnTo(appOrigin(req), t.via));
    forgetPayments(c.ctx.scope.cid); // 戻ってきたら読み直す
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
