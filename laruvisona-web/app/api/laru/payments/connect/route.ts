// 決済の口座をつなぐ（Stripe の登録の画面へ）。larubot.tokyo 側の 10 回目の返事の 5 章。LARU アカウントの形のときだけ（今の形では 404）。
//
// - 会社の管理者（admin）だけ。書き込みと同じく、画面の会社（x-laru-cid）とトークンの会社が違えば 409
// - larubot の口（POST /api/v1/payments/connect/link）を、その人のアクセストークンで呼ぶ。戻り先は larubot に登録した 2 つだけ：
//     Web のログイン（セッション）から → https://laruvisona.jp/api/laru/payments/return
//     アプリ（Authorization: Bearer）から → https://laruvisona.jp/api/laru/payments/return/app
// - 答えの URL は 1 回だけ使え、数分で切れる（Stripe の決まり）。押されたときに呼んで、すぐ開く。控えない・記録に出さない
import { hpContext } from '@/lib/hp-account/context';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { companyChangedRefusal, siteAdminRefusal } from '@/lib/hp-account/scope';
import { openPaymentsConnect } from '@/lib/hp-account/payments-connect';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (accountModeOrInvalid() !== 'larubot') return new Response(null, { status: 404 });
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = siteAdminRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  return openPaymentsConnect(req, c.ctx);
}
