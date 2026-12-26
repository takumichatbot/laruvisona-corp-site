// エージェンシーの会社だけが使う API（クライアントの会社・サイトを移す）の、入口の確かめ。2026-12-27
// LARU アカウントの形だけ。会社の管理者・エージェンシーのプランが有効・画面の会社が変わっていない、を 1 か所で見る
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hpServerClientFromEnv } from '@/lib/laru-auth/hp-server-client';
import { hpContext, type HpContext } from './context';
import { agencyAllowed } from './company-brand';
import { familyCids, type ClientDeps } from './client-companies';
import { companyChangedRefusal, siteAdminRefusal, siteWriteRefusal } from './scope';

export type AgencyApi = { ok: true; ctx: HpContext; agency: string; sub: string; deps: ClientDeps };
const fail = (status: number, error: string, code: string) => ({ ok: false as const, response: NextResponse.json({ error, code }, { status }) });

/** need：admin（会社を作る・移す）か write（クライアントの情報を直す） */
export async function agencyApi(req: Request, need: 'admin' | 'write' = 'admin'): Promise<AgencyApi | { ok: false; response: Response }> {
  const c = await hpContext();
  if (!c.ok) return c;
  const { ctx } = c;
  if (ctx.scope.mode !== 'larubot') return fail(404, 'この操作は使えません', 'not_available');
  const refused = (need === 'admin' ? siteAdminRefusal(ctx.scope) : siteWriteRefusal(ctx.scope)) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return { ok: false, response: refused };
  const allowed = await agencyAllowed(ctx);
  if (allowed === null) return fail(503, '契約を確認できませんでした', 'plan_unavailable');
  if (!allowed) return fail(403, 'エージェンシーのプランの機能です', 'agency_plan_required');
  return { ok: true, ctx, agency: ctx.scope.cid!, sub: ctx.user.id, deps: { db: ctx.service() as unknown as SupabaseClient, larubot: hpServerClientFromEnv() } };
}

/** エージェンシーの会社か、そのクライアントの会社のサイトか。違えば（無ければ）null・読めなければ 'unavailable' */
export async function familySite<T extends { company_public_id: string }>(db: SupabaseClient, agency: string, siteId: string, columns = 'id, name, company_public_id'): Promise<T | null | 'unavailable'> {
  const [site, cids] = await Promise.all([db.from('sites').select(columns).eq('id', siteId).maybeSingle(), familyCids(db, { cid: agency })]);
  if (site.error || !cids) return 'unavailable';
  const s = site.data as unknown as T | null;
  return s && cids.includes(s.company_public_id) ? s : null;
}
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
