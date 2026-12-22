// 今の形（Supabase）のお客さまのサイトを、LARU アカウントの会社へ引き継ぐ（運営だけ）。2026-12-16
//   GET  … Supabase の利用者（サイト・契約のある人）と、LARU アカウントで入った人を並べる（同じメールは組にする）
//   POST … { old_user_id, sub, cid, with_plan, dry_run } 1 人分を引き継ぐ（dry_run は数えるだけ）
// 運営：LARU アカウントの形で、ログインした人のメールが ADMIN_EMAIL（lib/adminAuth.ts）。決まりは lib/hp-account/legacy-transfer.ts
import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal } from '@/lib/hp-account/scope';
import { isAdminEmail } from '@/lib/adminAuth';
import { legacySupabaseServiceClient } from '@/lib/supabase/server';
import { postgrestConfigFromEnv, serviceDb } from '@/lib/db/postgrest';
import { mintInternalToken } from '@/lib/laru-auth/internal-token';
import { legacyOverview, newDbColumns, transferLegacyUser } from '@/lib/hp-account/legacy-transfer';
import { readContactBody } from '@/lib/contact-contract';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function operator() {
  const c = await hpContext();
  if (!c.ok) return { ok: false as const, response: c.response };
  if (c.ctx.scope.mode !== 'larubot' || !isAdminEmail(c.ctx.user.email)) {
    return { ok: false as const, response: NextResponse.json({ error: '運営だけが使えます' }, { status: 403 }) };
  }
  const oldDb = legacySupabaseServiceClient();
  const cfg = postgrestConfigFromEnv();
  if (!oldDb || !cfg) return { ok: false as const, response: NextResponse.json({ error: '引き継ぎの設定がありません（Supabase か新しい DB）' }, { status: 503 }) };
  return { ok: true as const, ctx: c.ctx, oldDb, cfg, newDb: serviceDb(cfg) };
}

export async function GET() {
  const o = await operator();
  if (!o.ok) return o.response;
  try {
    return NextResponse.json(await legacyOverview(o.oldDb, o.oldDb as unknown as Parameters<typeof legacyOverview>[1], o.newDb));
  } catch (e) {
    console.error('[laru/legacy] 並べられません:', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: '利用者を読み込めませんでした' }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const o = await operator();
  if (!o.ok) return o.response;
  const changed = companyChangedRefusal(req, o.ctx.scope);
  if (changed) return changed;
  let b: Record<string, unknown>;
  try { b = await readContactBody(req, 2_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  const oldUserId = b.old_user_id, sub = b.sub, cid = b.cid;
  if (typeof oldUserId !== 'string' || !UUID.test(oldUserId) || typeof sub !== 'string' || !UUID.test(sub)
    || typeof cid !== 'string' || !cid || cid.length > 200) {
    return NextResponse.json({ error: '引き継ぎ元・先を確かめてください' }, { status: 400 });
  }
  // 引き継ぎ先は、その人が LARU アカウントで入った会社（HP に記録した会社）だけ
  const { data: person, error } = await o.newDb.from('profiles').select('id, larubot_company_public_id').eq('id', sub).not('larubot_user_id', 'is', null).maybeSingle();
  if (error) return NextResponse.json({ error: '引き継ぎ先を確かめられませんでした' }, { status: 503 });
  if (!person || (person as { larubot_company_public_id: string | null }).larubot_company_public_id !== cid) {
    return NextResponse.json({ error: '引き継ぎ先の人と会社が合いません（その人が LARU アカウントで HP に入った会社だけにできます）' }, { status: 409 });
  }
  try {
    const columns = await newDbColumns(o.cfg.url, mintInternalToken({ role: 'service_role', sub: null }, o.cfg.secret));
    const r = await transferLegacyUser(o.oldDb, o.newDb, { oldUserId, sub, cid, withPlan: b.with_plan === true, dryRun: b.dry_run !== false, columns });
    console.log('[laru/legacy] 引き継ぎ', { dryRun: r.dryRun, sites: r.sites, skipped: r.skipped, plan: r.plan });
    return NextResponse.json(r);
  } catch (e) {
    console.error('[laru/legacy] 引き継げません:', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: `引き継げませんでした（${e instanceof Error ? e.message : 'error'}）。もう一度押すと続きから写します` }, { status: 503 });
  }
}
