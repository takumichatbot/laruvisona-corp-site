// 会社ごとに 1 つ、LARU SEO の記事を公開するサイト（正規の公開先）を、larubot に登録し直す（1 日 1 回）。2026-12-22・2026-12-23
// ふだんは、公開したとき・契約や設定が変わったとき・独自ドメインを変えたときに合わせている（lib/hp-account/article-target.ts）。
// そのとき larubot が答えなかった・サイトのページがまだ 200 でなかった分と、larubot の側で LARU SEO が付いた・外れた分を、ここで拾う（同じ登録を何度しても、変わらない）
// - 定期の処理から ADMIN_SECRET の Bearer で呼ぶ。LARU アカウントの形だけ（今の形は 404）
// - 運営の会社・審査用の見本の会社は、登録しない（companiesWithTargets が除く）
//
// 「LARUbot とつなぐ」にした問い合わせの欄のフォームも、ここで合わせ直す（larubot が答えなかった分を拾う。lib/hp-account/site-form-sync.ts。2026-12-27）
import { NextResponse } from 'next/server';
import { requireBearer } from '@/lib/scheduled-email';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { companiesWithTargets, syncArticleTarget } from '@/lib/hp-account/article-target';
import { syncAllForms } from '@/lib/hp-account/site-form-sync';
import { createServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (accountModeOrInvalid() !== 'larubot') return new Response(null, { status: 404 });
  const db = createServiceClient();
  const cids = await companiesWithTargets(db);
  if (!cids) return NextResponse.json({ error: 'db_unavailable' }, { status: 503 });
  const n: Record<string, number> = { companies: cids.length, done: 0, redirects: 0, none: 0, not_ready: 0, failed: 0 };
  for (const cid of cids) {
    const r = await syncArticleTarget(db, cid, 'nightly');
    n[r.kind] = (n[r.kind] ?? 0) + 1;
    if (r.redirects) n.redirects++;
  }
  return NextResponse.json({ ...n, forms: (await syncAllForms(db)) ?? 'db_unavailable' });
}
