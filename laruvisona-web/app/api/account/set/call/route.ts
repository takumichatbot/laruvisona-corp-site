import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { PLAN_COLUMNS, planForUse, readPlan } from '@/lib/hp-account/plan';
import { callNow } from '@/lib/laru-auth/company-plans';
import { setOfPlan } from '@/lib/set-plans';

export const dynamic = 'force-dynamic';

/*
  法人向けのセットの会社の、電話のいま（番号の用意がまだか・受け付けた件数）。2026-12-31
  ダッシュボードの契約の枠（components/sets/SetCall.tsx）が読む。セットの会社でなければ null。larubot が答えないときも null（何も出さない）
*/
export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c, none = () => NextResponse.json({ call: null }, { headers: { 'cache-control': 'no-store' } });
  if (ctx.scope.mode !== 'larubot' || !ctx.scope.cid || ctx.scope.agency) return none();
  const contract = await readPlan(ctx, `${PLAN_COLUMNS}, features`);
  if (!contract.ok || !contract.row || planForUse(contract.row).plan !== contract.row.plan || !setOfPlan(contract.row)) return none();
  const call = await callNow(ctx);
  return NextResponse.json({ call, admin: ctx.scope.perm === 'admin' }, { headers: { 'cache-control': 'no-store' } });
}
