// LARU SEO を含む契約の会社の、公開中のサイトを、記事の正規の公開先として larubot に登録し直す（1 日 1 回）。2026-12-22
// ふだんは、公開したとき・契約が変わったとき・独自ドメインを変えたときに登録している（lib/publication-target-sync.ts）。
// そのとき larubot が答えなかった・記事ページがまだ 200 でなかった分を、ここで拾う（同じ登録を何度しても、変わらない）
// - 定期の処理から ADMIN_SECRET の Bearer で呼ぶ。LARU アカウントの形だけ（今の形は 404）
import { NextResponse } from 'next/server';
import { requireBearer } from '@/lib/scheduled-email';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { companiesInUse, companyPlanForSite } from '@/lib/hp-account/plan';
import { withCompanyIds } from '@/lib/hp-account/site-laru';
import { laruEntitlement } from '@/lib/laru-entitlement';
import { reactivateWhenReady } from '@/lib/publication-target-sync';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (accountModeOrInvalid() !== 'larubot') return new Response(null, { status: 404 });
  const db = createServiceClient();
  const cids = await companiesInUse(db);
  if (!cids) return NextResponse.json({ error: 'db_unavailable' }, { status: 503 });
  const n = { companies: 0, sites: 0, done: 0, skipped: 0, failed: 0 };
  for (const cid of cids) {
    const plan = await companyPlanForSite(db, cid);
    if (!plan.ok || !laruEntitlement(plan.plan, plan.status).seo) continue;
    n.companies++;
    const { data, error } = await db.from('sites').select('id, slug, custom_domain, settings_json').eq('company_public_id', cid).eq('published', true);
    if (error) { n.failed++; continue; }
    for (const s of (data ?? []) as Array<{ id: string; slug: string | null; custom_domain: string | null; settings_json: unknown }>) {
      n.sites++;
      const r = await reactivateWhenReady({ ...s, settings_json: withCompanyIds(s.settings_json, cid) }, { event: 'nightly', ownerSeo: true });
      n[r.kind]++;
    }
  }
  return NextResponse.json(n);
}
