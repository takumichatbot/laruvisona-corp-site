import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, scopeCid } from '@/lib/hp-account/scope';
import { hpServerClientFromEnv, LarubotApiError } from '@/lib/laru-auth/hp-server-client';
import type { CalendarMembers } from '@/lib/scheduling/calendar-choice';

// GET /api/hp/calendar-members — いま開いている会社の人と、予定表（Google・Outlook）をつないでいるか。予約の担当者の画面で選ぶ。LARU アカウントの形だけ
// 予定の中身は、ここには来ない
export const dynamic = 'force-dynamic';

const answer = (r: CalendarMembers) => NextResponse.json(r, { headers: { 'Cache-Control': 'no-store' } });

export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c, cid = scopeCid(ctx.scope), refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const larubot = ctx.mode === 'larubot' && cid ? hpServerClientFromEnv() : null;
  if (!larubot || !cid) return answer({ state: 'off', items: [] });
  try { return answer({ state: 'ok', items: await larubot.calendarMembers(cid) }); }
  catch (e) {
    // 404：larubot で、まだ日程調整を使っていない会社（つなげる人が、まだいない）
    const none = e instanceof LarubotApiError && e.status === 404;
    if (!none) console.error('[scheduling] 予定表をつなげる人を読めません', cid, e instanceof LarubotApiError ? `${e.status} ${e.code}` : (e as Error)?.message);
    return answer({ state: none ? 'ok' : 'down', items: [] });
  }
}
