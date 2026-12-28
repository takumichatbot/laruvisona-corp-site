import { revalidatePath } from 'next/cache';
import { hpServerClientFromEnv } from '@/lib/laru-auth/hp-server-client';
import { PAGE_LATE, PAGE_NEEDS_PLAN, pagePlan, setBookingPage, type PageSite } from '@/lib/scheduling/booking-page';
import { seatsReady } from '@/lib/scheduling/seats-ready';
import { fail, owner, readBody, reply } from '@/lib/scheduling/server';

// ホームページは公開せずに、予約のページだけを出す・閉じる（{ open: true / false }）。会社の管理者だけ（公開・非公開と同じ）。2026-12-28
export const dynamic = 'force-dynamic';
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, auth = await owner(id, { need: 'admin', req });
  if (auth.response) return auth.response;
  const scope = auth.ctx.scope, cid = scope.mode === 'larubot' ? scope.cid : null;
  if (!cid) return reply({ error: '予約のページだけを出す形は、まだ使えません' }, 404);
  let open: boolean;
  try { const b = await readBody(req); if (typeof b.open !== 'boolean') throw Error(); open = b.open; } catch { return reply({ error: '入力を確認してください' }, 400); }
  const row = await auth.db.from('sites').select('id, name, slug, custom_domain, published, settings_json, created_at, updated_at, company_public_id').eq('id', id).maybeSingle();
  if (row.error) return fail(row.error);
  const site = row.data as PageSite | null;
  if (!site) return reply({ error: 'サイトが見つかりません' }, 404);
  if (open) {
    if (site.published) return reply({ error: 'ホームページを公開しているので、予約のページは、もう開いています' }, 409);
    if (!(await seatsReady(auth.db))) return reply({ error: '予約のページだけを出す形は、いま準備しています。もうしばらくお待ちください' }, 409);
    const calendar = await auth.db.from('hp_booking_calendars').select('on:config->enabled').eq('site_id', id).maybeSingle();
    if (calendar.error) return fail(calendar.error);
    if ((calendar.data as { on?: unknown } | null)?.on !== true) return reply({ error: '先に、「受付ルール」で、オンライン予約の受け付けを始めてください' }, 409);
    const plan = await pagePlan(auth.db, cid, hpServerClientFromEnv());
    if (plan === 'unknown') return reply({ error: 'ご契約を確かめられませんでした。時間をおいて、もう一度お試しください' }, 503);
    if (plan !== 'ok') return reply({ error: plan === 'late' ? PAGE_LATE : PAGE_NEEDS_PLAN, code: 'plan' }, 403);
  }
  if (!(await setBookingPage(auth.db, site, open))) return reply({ error: '保存できませんでした。時間をおいて、もう一度お試しください' }, 503);
  if (site.slug) revalidatePath(`/hp/${site.slug}`);
  return reply({ open });
}
