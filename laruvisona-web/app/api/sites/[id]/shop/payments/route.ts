import { claimPublicRate } from '@/lib/public-rate-limit';
import { merchantOnboarding, merchantStatus } from '@/lib/scheduling/merchant';
import { owner, reply } from '@/lib/scheduling/server';
import { stripeConnectAvailable } from '@/lib/scheduling/payments';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Context) {
  const auth = await owner((await params).id);
  if (auth.response) return auth.response;
  // LARU アカウントの形：ショップの決済は、会社の決済の口座（/api/laru/payments）を使う。この口（人ごとの口座）は使わない
  if (auth.laru) return reply({ ready: false, connected: false, available: false });
  try { return reply(await merchantStatus(auth.user.id, auth.db, undefined, 'shop')); }
  catch { return reply({ error: '入金先の状態を確認できませんでした' }, 503); }
}

export async function POST(req: Request, { params }: Context) {
  const auth = await owner((await params).id, { need: 'admin', req });
  if (auth.response) return auth.response;
  if (auth.laru || !stripeConnectAvailable() || process.env.HP_SHOP_PAYMENTS_ENABLED !== '1') {
    return reply({ error: 'ショップ決済の接続を準備中です' }, 503);
  }
  const rate = await claimPublicRate(auth.db, 'shop-connect', auth.user.id, 5, 60);
  if (rate === 'limited') return reply({ error: '少し待ってからお試しください' }, 429);
  if (rate === 'unavailable') return reply({ error: '接続受付を確認できません' }, 503);
  try { return reply(await merchantOnboarding({ id: auth.user.id }, auth.site.id, auth.db, undefined, 'shop')); }
  catch { return reply({ error: '接続の準備に失敗しました' }, 503); }
}
