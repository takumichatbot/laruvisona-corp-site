/*
  画面を開いていないとき（定期の仕事）に AI を使う会社の確かめ。2026-12-28
  画面からのとき（plan.ts の aiAccessRefusal）と同じ契約・同じ月の枠で数える。1 時間あたりの回数は、定期の仕事の側で決める
*/
import { hasFeature } from '../plan-limits';
import { hasServiceAccess } from '../subscription-access';
import type { HpContext, HpDb } from './context';
import { companyPlanForSite, planForUse } from './plan';
import { claimUsage } from './usage-budget';

export type Background = { ok: true; ctx: HpContext; /** 公開できる契約か */ publish: boolean } | { ok: false; why: 'limit' | 'suspended' | 'unavailable' };
/** who：頼んだ人（運営の会社だけ、枠を数えない。画面からのときと同じ） */
export async function backgroundAi(service: HpDb, cid: string, who: { sub: string; email: string | null }): Promise<Background> {
  const p = await companyPlanForSite(service, cid);
  if (!p.ok) return { ok: false, why: 'unavailable' };
  if (p.suspended || p.client?.state === 'stopped') return { ok: false, why: 'suspended' };
  const row = planForUse({ plan: p.plan, subscription_status: p.status });
  const ctx = { mode: 'larubot', user: { id: who.sub, email: who.email }, scope: { mode: 'larubot', userId: who.sub, cid, perm: 'admin', ...(p.client ? { agency: p.client.agency } : {}) }, db: service, service: () => service } as unknown as HpContext;
  const no = await claimUsage(ctx, row.plan, 'ai', 0);
  if (no) return { ok: false, why: no.status === 429 ? 'limit' : 'unavailable' };
  return { ok: true, ctx, publish: hasFeature(row.plan, 'publish') && hasServiceAccess(row.subscription_status) };
}
