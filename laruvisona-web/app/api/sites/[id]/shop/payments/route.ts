import { claimPublicRate } from '@/lib/public-rate-limit';
import { merchantOnboarding, merchantStatus } from '@/lib/scheduling/merchant';
import { owner, reply } from '@/lib/scheduling/server';
import { stripeConnectAvailable } from '@/lib/scheduling/payments';
import { companyMerchant } from '@/lib/hp-account/company-merchant';
import { openPaymentsConnect } from '@/lib/hp-account/payments-connect';
import { clearPaymentsBack } from '@/lib/hp-account/payments-back';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Context) {
  const auth = await owner((await params).id);
  if (auth.response) return auth.response;
  // LARU アカウントの形：ショップの入金先は、会社の口座（larubot が持つ。/api/laru/payments と同じ）。company：会社の口座である印
  if (auth.laru) {
    const available = stripeConnectAvailable() && process.env.HP_SHOP_PAYMENTS_ENABLED === '1';
    const scope = auth.ctx.scope;
    if (scope.mode !== 'larubot' || !scope.cid) return reply({ ready: false, connected: false, available: false, company: true });
    try {
      const m = await companyMerchant(scope.cid, { fresh: new URL(_req.url).searchParams.get('fresh') === '1' });
      return reply({ available, connected: m.connected, ready: m.ready, company: true, can_connect: scope.perm === 'admin' });
    } catch { return reply({ error: '入金先の状態を確認できませんでした' }, 503); }
  }
  try { return reply(await merchantStatus(auth.user.id, auth.db, undefined, 'shop')); }
  catch { return reply({ error: '入金先の状態を確認できませんでした' }, 503); }
}

export async function POST(req: Request, { params }: Context) {
  const auth = await owner((await params).id, { need: 'admin', req });
  if (auth.response) return auth.response;
  // LARU アカウントの形：会社の口座をつなぐ（larubot の登録の画面。戻り先は /api/laru/payments/return → ショップの画面）
  // 予約の画面から出かけた印が残っていれば消す（戻り先はショップ。lib/hp-account/payments-back.ts）
  if (auth.laru) {
    const res = await openPaymentsConnect(req, auth.ctx);
    if (res.ok) res.headers.append('set-cookie', clearPaymentsBack());
    return res;
  }
  if (!stripeConnectAvailable() || process.env.HP_SHOP_PAYMENTS_ENABLED !== '1') {
    return reply({ error: 'ショップ決済の接続を準備中です' }, 503);
  }
  const rate = await claimPublicRate(auth.db, 'shop-connect', auth.user.id, 5, 60);
  if (rate === 'limited') return reply({ error: '少し待ってからお試しください' }, 429);
  if (rate === 'unavailable') return reply({ error: '接続受付を確認できません' }, 503);
  try { return reply(await merchantOnboarding({ id: auth.user.id }, auth.site.id, auth.db, undefined, 'shop')); }
  catch { return reply({ error: '接続の準備に失敗しました' }, 503); }
}
