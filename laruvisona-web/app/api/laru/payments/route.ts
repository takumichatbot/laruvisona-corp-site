// 会社の決済の口座の状態（larubot.tokyo 側の 10 回目の返事の 3 章）。LARU アカウントの形のときだけ（今の形では 404）。
//
// - 会社の人（admin・member・readonly）が読める。答えは state・charges_enabled・can_continue と、この人が口座をつなげるか（admin だけ）
// - 連結アカウントの ID は出さない（HP のサーバーの Checkout だけが使う）
// - larubot の値を 1 分まで控える（larubot 側の決まりは 5 分まで）。?fresh=1 なら控えを使わない（Stripe の画面から戻ったとき）
import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { companyRefusal } from '@/lib/hp-account/scope';
import { LarubotApiError, cachedPayments, hpServerClientFromEnv } from '@/lib/laru-auth/hp-server-client';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'cache-control': 'no-store' };

export async function GET(req: Request) {
  if (accountModeOrInvalid() !== 'larubot') return new Response(null, { status: 404 });
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = companyRefusal(c.ctx.scope);
  if (refused) return refused;
  if (c.ctx.scope.mode !== 'larubot' || !c.ctx.scope.cid) return new Response(null, { status: 404 });
  const client = hpServerClientFromEnv();
  if (!client) return NextResponse.json({ error: 'not_configured' }, { status: 503, headers: NO_STORE });

  const fresh = new URL(req.url).searchParams.get('fresh') === '1';
  try {
    const p = await cachedPayments(client, c.ctx.scope.cid, { fresh });
    return NextResponse.json(
      { state: p.state, charges_enabled: p.chargesEnabled, can_continue: p.canContinue, can_connect: c.ctx.scope.perm === 'admin' },
      { headers: NO_STORE },
    );
  } catch (e) {
    const code = e instanceof LarubotApiError ? e.code : 'network';
    console.error('[laru/payments] 口座の状態を読めません', code);
    if (e instanceof LarubotApiError && e.status === 404) return NextResponse.json({ error: 'company_not_found' }, { status: 404, headers: NO_STORE });
    if (e instanceof LarubotApiError && e.status === 429) {
      return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { ...NO_STORE, ...(e.retryAfter !== null ? { 'retry-after': String(e.retryAfter) } : {}) } });
    }
    return NextResponse.json({ error: 'payments_unavailable', code }, { status: 502, headers: NO_STORE });
  }
}
