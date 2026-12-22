// larubot.tokyo の会社の確かめ（1 日 1 回）。larubot 側の 10 回目の返事の 2 章。
//
// HP が持っている会社（新しい DB のサイトの会社・契約の会社）を larubot へ送り、消えた会社（閉じた・larubot に無い）は、
// 知らせの company-deleted を受けたときと同じに扱う（知らせの取りこぼしの守り）。あわせて古い控えを消す（laruhp_security_events_prune）。
// 消えた会社（この 30 日）の写真・Web の契約・会社ごとの控えも、残っていれば片付ける（lib/hp-account/company-gone.ts）。
// - 定期の処理から ADMIN_SECRET の Bearer で呼ぶ（ほかの定期の処理と同じ）
// - larubot（LARUBOT_ISSUER）・HP の鍵・新しい DB のどれかが無ければ 404
// - 守り：消えたと言われた会社が多すぎる（3 社より多く、かつ半分より多い）ときは、何も消さずに止める（larubot 側の誤りでサイトを失わない）。
//   消す前に、その会社だけをもう一度 larubot に確かめる（一時の誤りで消さない）
// - ?dry=1：数えるだけ（何も消さない・控えも掃除しない）。server.js が起動のあとに 1 回だけ呼び、数をログに残す
import { NextResponse } from 'next/server';
import { requireBearer } from '@/lib/scheduled-email';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { LarubotApiError, hpServerClientFromEnv } from '@/lib/laru-auth/hp-server-client';
import { planCompanies } from '@/lib/hp-account/plan';
import { cleanUpGoneCompany, goneLine, recentlyGoneCompanies } from '@/lib/hp-account/company-gone';
import type { SupabaseClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';
const PAGE = 1000;

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const cfg = postgrestConfigFromEnv();
  const client = hpServerClientFromEnv();
  if (!cfg || !client) return new Response(null, { status: 404 });
  const db = serviceDb(cfg);
  const dry = new URL(req.url).searchParams.get('dry') === '1';

  // HP が持っている会社（どれも larubot のトークン・知らせから受け取った cid。試しのデータは本番の DB に置かない）
  const cids = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('sites').select('company_public_id').order('company_public_id').range(from, from + PAGE - 1);
    if (error) {
      console.error('[cron/laru-companies] 会社を読めません', 'sites', error.code);
      return NextResponse.json({ error: 'db_unavailable' }, { status: 503 });
    }
    for (const row of (data ?? []) as { company_public_id?: unknown }[]) if (typeof row.company_public_id === 'string' && row.company_public_id) cids.add(row.company_public_id);
    if (!data || data.length < PAGE) break;
  }
  const planned = await planCompanies(db, PAGE);
  if (!planned) {
    console.error('[cron/laru-companies] 会社を読めません', 'laruhp_company_plans');
    return NextResponse.json({ error: 'db_unavailable' }, { status: 503 });
  }
  for (const cid of planned) cids.add(cid);

  let gone: string[] = [];
  if (cids.size) {
    try {
      gone = (await client.companiesGone([...cids])).filter((c) => cids.has(c));
      if (gone.length && !dry && !(gone.length > 3 && gone.length * 2 > cids.size)) {
        const again = new Set(await client.companiesGone(gone));
        gone = gone.filter((c) => again.has(c));
      }
    } catch (e) {
      const code = e instanceof LarubotApiError ? e.code : 'network';
      console.error('[cron/laru-companies] larubot に確かめられません', code);
      return NextResponse.json({ error: 'larubot_unavailable', code }, { status: 502 });
    }
  }
  if (gone.length > 3 && gone.length * 2 > cids.size) {
    console.error('[cron/laru-companies] 消えたと言われた会社が多すぎるので止めました', `checked=${cids.size}`, `gone=${gone.length}`);
    return NextResponse.json({ error: 'too_many_gone', checked: cids.size, gone: gone.length }, { status: 409 });
  }

  if (dry) return NextResponse.json({ dry: true, checked: cids.size, gone: gone.length });

  const day = new Date().toISOString().slice(0, 10);
  let deleted = 0;
  for (const cid of gone) {
    const { data, error } = await db.rpc('laruhp_security_event', {
      p_jti: `companies-status:${cid}:${day}`, p_kind: 'company-deleted', p_toe: new Date().toISOString(),
      p_cid: cid, p_sub: null, p_perm: null, p_payload: { source: 'companies-status' },
    });
    if (error) {
      console.error('[cron/laru-companies] 消えた会社を反映できません', error.code);
      return NextResponse.json({ error: 'db_unavailable', checked: cids.size, gone: gone.length, deleted }, { status: 503 });
    }
    if (!(data as { duplicate?: boolean } | null)?.duplicate) deleted++;
  }
  // 知らせで消えた会社も含めて、残っているものを片付ける
  const cleaned = { companies: 0, photos: 0, left: 0 };
  const service = db as unknown as SupabaseClient;
  for (const cid of new Set([...gone, ...await recentlyGoneCompanies(service)])) {
    const r = await cleanUpGoneCompany(service, cid);
    cleaned.companies++; cleaned.photos += r.photos;
    if (r.left.length) { cleaned.left++; console.error('[cron/laru-companies] 片付けの残り', goneLine(r)); }
  }
  const pruned = await db.rpc('laruhp_security_events_prune');
  console.info('[cron/laru-companies]', `checked=${cids.size}`, `gone=${gone.length}`, `deleted=${deleted}`, `cleaned=${cleaned.companies} photos=${cleaned.photos} left=${cleaned.left}`);
  return NextResponse.json({ checked: cids.size, gone: gone.length, deleted, cleaned, pruned: pruned.error ? null : pruned.data });
}
